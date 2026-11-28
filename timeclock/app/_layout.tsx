import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useDevice } from '../src/store/device';

export default function RootLayout() {
  const device = useDevice((s) => s.device);
  const hydrated = useDevice((s) => s.hydrated);
  const hydrate = useDevice((s) => s.hydrate);
  useEffect(() => { hydrate(); }, [hydrate]);

  const ready = !!device;
  // Keep the navigator mounted while loading (same trick as the POS app) and cover it with a loader.
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={!ready}>
          <Stack.Screen name="setup" />
        </Stack.Protected>
        <Stack.Protected guard={ready}>
          <Stack.Screen name="clock" />
          <Stack.Screen name="capture" options={{ animation: 'fade', gestureEnabled: false }} />
        </Stack.Protected>
      </Stack>
      {!hydrated && <View style={[StyleSheet.absoluteFill, styles.overlay]}><ActivityIndicator size="large" /></View>}
    </>
  );
}

const styles = StyleSheet.create({ overlay: { justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff' } });
