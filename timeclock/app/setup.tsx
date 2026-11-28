import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, checkDevice } from '../src/api/client';
import { Brand, Button, Card, Input, colors } from '../src/components/ui';
import { DEFAULT_API_URL } from '../src/config/env';
import { setServerTime } from '../src/lib/time';
import { cleanBase } from '../src/lib/url';
import { useDevice } from '../src/store/device';

export default function Setup() {
  const save = useDevice((s) => s.save);
  const [url, setUrl] = useState(DEFAULT_API_URL);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function connect() {
    const base = cleanBase(url);
    if (!/^https?:\/\/.+\..*|^https?:\/\/localhost|^https?:\/\/\d/i.test(base)) return setError('Enter the server address, for example http://192.168.1.84:4000');
    if (!key.trim().startsWith('JTC-')) return setError('The setup key starts with JTC-. Copy it from HR → Time Clock Phones.');
    setBusy(true); setError('');
    try {
      const r = await checkDevice(base, key.trim());
      setServerTime(r.serverTime);
      await save({ baseUrl: base, deviceKey: key.trim(), deviceName: r.device, company: r.company });
      router.replace('/clock');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not connect');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
          <View style={{ marginTop: 28, marginBottom: 4 }}>
            <Brand title="Set up this phone" subtitle="Ask HR for the setup key (HR → Time Clock Phones). You only do this once." />
          </View>
          <Card style={{ gap: 16, padding: 18 }}>
            <Input label="Server address" value={url} onChangeText={(t) => { setUrl(t); setError(''); }} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.1.84:4000" />
            <Input label="Setup key" value={key} onChangeText={(t) => { setKey(t); setError(''); }} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="JTC-…" />
            {error ? <Text style={{ color: colors.danger, fontWeight: '600' }} accessibilityRole="alert">{error}</Text> : null}
            <Button title="Connect" onPress={connect} loading={busy} disabled={!url.trim() || !key.trim()} />
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
