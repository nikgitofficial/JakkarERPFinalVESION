import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { ApiError, api, type Balance } from '../src/api/client';
import { Button, Card, Chip, DateField, ErrorBox, Input, LogoLoader, Screen, colors } from '../src/components/ui';
import { longDate } from '../src/lib/format';
import { useLoad } from '../src/lib/useLoad';


export default function ApplyLeave() {
  const { data, error: loadErr } = useLoad<{ balances: Balance[] }>('/leave');
  const me = useLoad<{ today: string }>('/me');
  const [typeId, setTypeId] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data || !me.data) return <Screen>{loadErr ? <ErrorBox message={loadErr} /> : <LogoLoader />}</Screen>;

  const start = from ?? me.data.today;
  const end = to && to >= start ? to : start;
  const type = data.balances.find((b) => b.id === typeId);

  async function submit() {
    if (!typeId) return setError('Choose the leave type');
    if (reason.trim().length < 3) return setError('Tell HR the reason');
    setBusy(true); setError('');
    try {
      const r = await api<{ request_no: string; days: number }>('/leave', 'POST', { leaveTypeId: typeId, dateFrom: start, dateTo: end, reason: reason.trim() });
      router.back();
      setTimeout(() => router.navigate('/(tabs)/leave'), 0);
      void r;
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not send the request'); setBusy(false); }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <Screen>
        <Card style={{ gap: 16, padding: 18 }}>
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>Leave type</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{data.balances.map((b) => <Chip key={b.id} label={b.name} selected={typeId === b.id} onPress={() => { setTypeId(b.id); setError(''); }} />)}</View>
            {type ? <Text style={{ color: colors.muted, fontSize: 13 }}>{type.left === null ? (type.is_paid ? 'No yearly limit.' : 'Unpaid leave: no pay for these days.') : `${type.left} day${type.left === 1 ? '' : 's'} left this year.`}</Text> : null}
          </View>
          <DateField label="From" value={start} shown={longDate(start)} onChange={(v) => { setFrom(v); if (to && to < v) setTo(null); setError(''); }} />
          <DateField label="To" value={end} shown={longDate(end)} onChange={(v) => { setTo(v < start ? start : v); setError(''); }} />
          <Input label="Reason" value={reason} onChangeText={(t) => { setReason(t); setError(''); }} placeholder="e.g. Family event" maxLength={200} multiline style={{ minHeight: 84, textAlignVertical: 'top' }} />
          <Text style={{ color: colors.muted, fontSize: 13 }}>Rest days and holidays are not counted. HR will approve or decline your request.</Text>
          <ErrorBox message={error} />
          <Button title="Send request" onPress={submit} loading={busy} />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}
