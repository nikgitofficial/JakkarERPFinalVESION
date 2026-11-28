import { CameraView, useCameraPermissions } from 'expo-camera';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Text, Vibration, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, timeclock, type PunchResult } from '../src/api/client';
import { Button, colors } from '../src/components/ui';
import { usePunch } from '../src/store/punch';

const COUNTDOWN = 3;
const RESULT_SECONDS = 6;

/** A small JPEG (about 30 to 60 KB) sent as base64, like the POS profile photo: reliable on weak connections. */
async function shrink(uri: string) {
  const ctx = ImageManipulator.manipulate(uri);
  ctx.resize({ width: 384 });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: 0.6, format: SaveFormat.JPEG, base64: true });
  if (!out.base64) throw new Error('Could not read the photo');
  return { uri: out.uri, base64: out.base64 };
}

type Phase = 'aim' | 'sending' | 'done' | 'error';

export default function Capture() {
  const pending = usePunch((s) => s.pending);
  const setPending = usePunch((s) => s.set);
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(COUNTDOWN);
  const [phase, setPhase] = useState<Phase>('aim');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PunchResult | null>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [left, setLeft] = useState(RESULT_SECONDS);
  const shooting = useRef(false);

  const finish = useCallback(() => { setPending(null); router.back(); }, [setPending]);

  // Nothing to do here without a checked PIN (e.g. the app was restored on this screen).
  useEffect(() => { if (!pending) router.replace('/clock'); }, [pending]);

  const shoot = useCallback(async () => {
    if (shooting.current || !camera.current || !pending) return;
    shooting.current = true; setPhase('sending'); setError('');
    try {
      const shot = await camera.current.takePictureAsync({ quality: 0.5, skipProcessing: false });
      const small = await shrink(shot.uri);
      setPhotoUri(small.uri);
      const r = await timeclock.punch(pending.ticket, small.base64);
      Vibration.vibrate(r.kind === 'IN' ? 60 : [0, 60, 80, 60]);
      setResult(r); setPhase('done');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your punch. Try again.');
      setPhase('error');
    } finally {
      shooting.current = false;
    }
  }, [pending]);

  // 3-2-1 once the camera is ready, then the photo is taken by itself.
  useEffect(() => {
    if (phase !== 'aim' || !ready) return;
    if (count <= 0) { shoot(); return; }
    const t = setTimeout(() => setCount((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, ready, count, shoot]);

  // Back to the PIN screen a few seconds after success so the next person can go.
  useEffect(() => {
    if (phase !== 'done') return;
    if (left <= 0) { finish(); return; }
    const t = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, left, finish]);

  if (!pending) return null;
  const isIn = pending.kind === 'IN';

  if (!permission) return null;
  if (!permission.granted) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: 24, justifyContent: 'center', gap: 14 }}>
        <Text style={{ fontSize: 20, fontWeight: '800', textAlign: 'center' }}>Camera access is needed</Text>
        <Text style={{ color: colors.muted, textAlign: 'center' }}>The time clock takes your photo each time you time in or out.</Text>
        <Button title="Allow camera" onPress={requestPermission} />
        <Button title="Cancel" variant="ghost" onPress={finish} />
      </SafeAreaView>
    );
  }

  if (phase === 'done' && result) {
    const late = result.kind === 'IN' && result.lateMinutes > 0;
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: result.applied ? '#F0FDF4' : '#FFFBEB', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
        {photoUri && <Image source={{ uri: photoUri }} style={{ width: 150, height: 200, borderRadius: 16, borderWidth: 3, borderColor: colors.ok }} />}
        <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, textAlign: 'center' }}>{result.kind === 'IN' ? 'Time in' : 'Time out'} recorded</Text>
        <Text style={{ fontSize: 22, color: colors.text }}>{result.name}</Text>
        <Text style={{ fontSize: 44, fontWeight: '800', color: colors.primary }}>{result.time}</Text>
        {late && <Text style={{ color: colors.warn, fontWeight: '700', fontSize: 16 }}>Late by {result.lateMinutes} minute{result.lateMinutes === 1 ? '' : 's'}</Text>}
        {result.kind === 'OUT' && result.workedHours != null && <Text style={{ color: colors.muted, fontSize: 16 }}>Hours worked today: {result.workedHours}</Text>}
        {!result.applied && <Text style={{ color: colors.warn, textAlign: 'center', fontWeight: '600' }}>Saved, but your attendance was not changed: {result.note}. Tell HR.</Text>}
        <Text style={{ color: colors.muted, marginTop: 8 }}>Next person in {left}…</Text>
        <Button title="Done" onPress={finish} style={{ minWidth: 160 }} />
      </SafeAreaView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView ref={camera} style={{ flex: 1 }} facing="front" onCameraReady={() => setReady(true)} />
      <SafeAreaView pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'space-between' }}>
        <View style={{ margin: 16, padding: 12, borderRadius: 12, backgroundColor: '#000a' }}>
          <Text style={{ color: '#fff', textAlign: 'center', fontSize: 20, fontWeight: '800' }}>{pending.firstName}, {isIn ? 'time in' : 'time out'}</Text>
          <Text style={{ color: '#fff', textAlign: 'center', marginTop: 2 }}>Look at the camera</Text>
        </View>

        <View style={{ alignItems: 'center' }} pointerEvents="none">
          <View style={{ width: 230, height: 300, borderRadius: 150, borderWidth: 4, borderColor: phase === 'error' ? colors.danger : '#fff', opacity: 0.85 }} />
          {phase === 'aim' && ready && count > 0 && <Text style={{ position: 'absolute', top: 100, color: '#fff', fontSize: 96, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 8 }}>{count}</Text>}
        </View>

        <View style={{ margin: 16, gap: 10 }}>
          {phase === 'sending' && <Text style={{ color: '#fff', textAlign: 'center', fontSize: 18, fontWeight: '700', backgroundColor: '#000a', padding: 12, borderRadius: 12 }}>Saving…</Text>}
          {phase === 'error' && (
            <View style={{ backgroundColor: '#fff', borderRadius: 14, padding: 14, gap: 10 }}>
              <Text style={{ color: colors.danger, fontWeight: '700', textAlign: 'center' }} accessibilityRole="alert">{error}</Text>
              <Button title="Try again" onPress={() => { setPhase('aim'); setCount(COUNTDOWN); }} />
            </View>
          )}
          {phase === 'aim' && <Button title="Take photo now" onPress={shoot} disabled={!ready} />}
          {phase !== 'sending' && <Button title="Cancel" variant="ghost" onPress={finish} style={{ backgroundColor: '#fff' }} />}
        </View>
      </SafeAreaView>
    </View>
  );
}
