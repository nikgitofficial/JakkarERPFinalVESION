import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, timeclock } from '../src/api/client';
import { PinPad } from '../src/components/PinPad';
import { Button, Input, LogoMark, colors, serif } from '../src/components/ui';
import { greeting, nowMs, phParts, setServerTime, two } from '../src/lib/time';
import { useDevice } from '../src/store/device';
import { usePunch } from '../src/store/punch';

const PIN_LENGTH = 6;

function useClock() {
  const [ms, setMs] = useState(nowMs());
  useEffect(() => { const t = setInterval(() => setMs(nowMs()), 1000); return () => clearInterval(t); }, []);
  return phParts(ms);
}

/** Press and hold the company name for 2 seconds, then enter the setup key to unlink this phone. */
function UnlinkDialog({ onClose }: { onClose: () => void }) {
  const device = useDevice((s) => s.device)!;
  const clear = useDevice((s) => s.clear);
  const [key, setKey] = useState(''); const [error, setError] = useState('');
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0008', justifyContent: 'center', padding: 24 }}>
        <View style={{ backgroundColor: '#fff', borderRadius: 10, padding: 18, gap: 12 }}>
          <Text style={{ fontSize: 20, fontWeight: '800', fontFamily: serif, color: colors.text }}>Unlink this phone</Text>
          <Text style={{ color: colors.muted }}>Enter the setup key to remove this phone from the time clock.</Text>
          <Input label="Setup key" value={key} onChangeText={(t) => { setKey(t); setError(''); }} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="JTC-…" />
          {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
          <Button title="Unlink" variant="danger" onPress={() => (key.trim() === device.deviceKey ? clear() : setError('That is not this phone’s key'))} disabled={!key} />
          <Button title="Cancel" variant="ghost" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

export default function Clock() {
  useKeepAwake();
  const device = useDevice((s) => s.device)!;
  const setPending = usePunch((s) => s.set);
  const t = useClock();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [unlink, setUnlink] = useState(false);
  const busyRef = useRef(false);

  // Sync with the server's clock and check the connection now and then.
  const sync = useCallback(async () => {
    try { const r = await timeclock.ping(); setServerTime(r.serverTime); setOffline(false); } catch (e) { if (e instanceof ApiError && e.isNetwork) setOffline(true); }
  }, []);
  useEffect(() => { sync(); const i = setInterval(sync, 60_000); return () => clearInterval(i); }, [sync]);

  const submit = useCallback(async (value: string) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const r = await timeclock.identify(value);
      setServerTime(r.serverTime);
      setPending({ ticket: r.ticket, kind: r.kind, name: r.name, firstName: r.firstName });
      setPin('');
      router.push('/capture');
    } catch (e) {
      setPin('');
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      busyRef.current = false; setBusy(false);
    }
  }, [setPending]);

  function onChange(v: string) {
    setPin(v); setError('');
    if (v.length === PIN_LENGTH) submit(v);          // sends itself on the 6th digit
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'space-between', paddingVertical: 16 }}>
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Pressable delayLongPress={2000} onLongPress={() => setUnlink(true)} accessibilityHint="Press and hold to unlink this phone" style={{ alignItems: 'center', gap: 6 }}>
            <LogoMark size={34} />
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text, fontFamily: serif }}>{device.company}</Text>
          </Pressable>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{device.deviceName}</Text>
        </View>

        <View style={{ alignItems: 'center' }}>
          <Text style={{ fontSize: 56, fontWeight: '800', color: colors.text, fontFamily: serif, fontVariant: ['tabular-nums'] }}>{t.h12}:{two(t.minutes)}<Text style={{ fontSize: 22, color: colors.muted }}> {t.ampm}</Text></Text>
          <Text style={{ color: colors.muted, fontSize: 15 }}>{t.date}</Text>
          <Text style={{ marginTop: 14, fontSize: 18, fontWeight: '700', color: colors.text }}>{greeting(t.h24)}! Enter your PIN</Text>
        </View>

        <View style={{ alignItems: 'center', gap: 12, minHeight: 360 }}>
          <PinPad length={PIN_LENGTH} value={pin} onChange={onChange} disabled={busy} />
          <Text style={{ minHeight: 40, color: colors.danger, fontWeight: '700', textAlign: 'center', paddingHorizontal: 24 }} accessibilityLiveRegion="polite">
            {busy ? 'Checking…' : error}
          </Text>
        </View>

        <Text style={{ color: offline ? colors.danger : colors.muted, fontSize: 12, fontWeight: offline ? '700' : '400' }}>
          {offline ? 'No connection. Punches can’t be saved until it comes back.' : 'Connected'}
        </Text>
      </View>
      {unlink && <UnlinkDialog onClose={() => setUnlink(false)} />}
    </SafeAreaView>
  );
}
