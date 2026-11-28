import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { LogoLoader, colors, serif } from '../src/components/ui';
import { useSession } from '../src/store/session';

export default function RootLayout() {
  const token = useSession((s) => s.token);
  const hydrated = useSession((s) => s.hydrated);
  const hydrate = useSession((s) => s.hydrate);
  useEffect(() => { hydrate(); }, [hydrate]);
  const signedIn = !!token;
  const header = { headerStyle: { backgroundColor: '#fff' }, headerTintColor: colors.primary, headerTitleStyle: { color: colors.text, fontFamily: serif, fontWeight: '800' as const }, headerShadowVisible: false };
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={!signedIn}><Stack.Screen name="login" /></Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="payslip/[id]" options={{ headerShown: true, title: 'Payslip', ...header }} />
          <Stack.Screen name="apply-leave" options={{ headerShown: true, title: 'Apply for leave', presentation: 'modal', ...header }} />
          <Stack.Screen name="notice" options={{ headerShown: true, title: 'Notice of absence', presentation: 'modal', ...header }} />
        </Stack.Protected>
      </Stack>
      {!hydrated && <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, justifyContent: 'center' }]}><LogoLoader /></View>}
    </>
  );
}
