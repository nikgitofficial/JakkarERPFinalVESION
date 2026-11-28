import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, login } from '../src/api/client';
import { Brand, Button, Card, ErrorBox, Input, colors } from '../src/components/ui';
import { DEFAULT_API_URL } from '../src/config/env';
import { cleanBase } from '../src/lib/url';
import { useSession } from '../src/store/session';

export default function Login() {
  const { baseUrl, setBase, signIn } = useSession();
  const [server, setServer] = useState(baseUrl || DEFAULT_API_URL);
  const [showServer, setShowServer] = useState(!(baseUrl || DEFAULT_API_URL));
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    const base = cleanBase(server);
    if (!/^https?:\/\/.+/i.test(base)) { setShowServer(true); return setError('Enter the server address, for example http://192.168.1.84:4000'); }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter your work email');
    if (!/^\d{6}$/.test(pin)) return setError('Your PIN is 6 digits');
    setBusy(true); setError('');
    try {
      const r = await login(base, email.trim(), pin);
      await setBase(base);
      await signIn(r.token);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not sign in'); setPin(''); } finally { setBusy(false); }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} keyboardShouldPersistTaps="handled">
          <View style={{ marginTop: 28 }}><Brand title="Jakkar Staff" subtitle="Sign in with your work email. Your password is the 6-digit PIN you use on the time clock." /></View>
          <Card style={{ gap: 16, padding: 18 }}>
            <Input label="Work email" value={email} onChangeText={(t) => { setEmail(t); setError(''); }} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" autoComplete="email" placeholder="you@company.com" />
            <Input label="PIN" value={pin} onChangeText={(t) => { setPin(t.replace(/\D/g, '').slice(0, 6)); setError(''); }} secureTextEntry keyboardType="number-pad" maxLength={6} placeholder="6 digits" onSubmitEditing={submit} />
            {showServer && <Input label="Server address" value={server} onChangeText={(t) => { setServer(t); setError(''); }} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.1.84:4000" hint="Ask HR if you are not sure." />}
            <ErrorBox message={error} />
            <Button title="Sign in" onPress={submit} loading={busy} disabled={!email || pin.length < 6} />
            {!showServer && <Pressable onPress={() => setShowServer(true)} accessibilityRole="button"><Text style={{ color: colors.primary, fontWeight: '700', textAlign: 'center' }}>Change server address</Text></Pressable>}
          </Card>
          <Text style={{ color: colors.muted, textAlign: 'center', fontSize: 13, lineHeight: 19 }}>Forgot your PIN? Ask HR to reset it. HR also needs your work email on your employee profile.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
