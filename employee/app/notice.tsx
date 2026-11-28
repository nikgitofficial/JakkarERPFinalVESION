import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { ApiError, api } from '../src/api/client';
import { Button, Card, Chip, DateField, ErrorBox, Input, LogoLoader, Screen, colors } from '../src/components/ui';
import { longDate } from '../src/lib/format';
import { useLoad } from '../src/lib/useLoad';

const KINDS = [['ABSENT', 'Absent'], ['LATE', 'Late'], ['HALF_DAY', 'Half day']] as const;

export default function Notice() {
  const me = useLoad<{ today: string }>('/me');
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('ABSENT');
  const [date, setDate] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!me.data) return <Screen>{me.error ? <ErrorBox message={me.error} /> : <LogoLoader />}</Screen>;
  const d = date ?? me.data.today;

  async function submit() {
    if (reason.trim().length < 3) return setError('Tell HR the reason');
    setBusy(true); setError('');
    try { await api('/notices', 'POST', { noticeDate: d, kind, reason: reason.trim() }); router.back(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not send the notice'); setBusy(false); }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <Screen>
        <Card style={{ gap: 16, padding: 18 }}>
          <Text style={{ color: colors.body, lineHeight: 21 }}>Let HR know you will be absent, late or leaving half a day. A notice does not excuse the day by itself. HR will review it.</Text>
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>What happened</Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{KINDS.map(([k, l]) => <Chip key={k} label={l} selected={kind === k} onPress={() => setKind(k)} />)}</View>
          </View>
          <DateField label="Date" value={d} shown={longDate(d)} onChange={(v) => { setDate(v); setError(''); }} />
          <Input label="Reason" value={reason} onChangeText={(t) => { setReason(t); setError(''); }} placeholder="e.g. Fever, doctor's appointment" maxLength={300} multiline style={{ minHeight: 84, textAlignVertical: 'top' }} />
          <ErrorBox message={error} />
          <Button title="Send notice" onPress={submit} loading={busy} />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}
