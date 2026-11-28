import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Animated, Platform, RefreshControl, ScrollView, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';

// Same look as the Jakkar ERP website: brand red, warm paper background, near-square corners, serif headings.
export const colors = {
  primary: '#D00000', primaryDark: '#A80000', primaryTint: '#FDECEC', brand: '#FA0000',
  bg: '#F7F6F6', card: '#FFFFFF', text: '#1A1A1A', body: '#4F4F4F', muted: '#6B6B6B',
  border: '#E5E2E2', inputBorder: '#8A8585', danger: '#B42318', warn: '#B45309', ok: '#15803D',
};
export const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' });
export const radius = 6;
export const shadow = { shadowColor: '#1A1A1A', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 } as const;

/** The real Jakkar logo (a check inside a framed box). */
export function LogoMark({ size = 40 }: { size?: number }) {
  return <Image source={require('../../assets/logo.png')} style={{ width: size * 0.916, height: size }} resizeMode="contain" accessibilityLabel="Jakkar logo" />;
}

/** Logo and title block used at the top of the first screens. */
export function Brand({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 10 }}>
      <LogoMark size={56} />
      <Text style={{ fontSize: 26, fontWeight: '800', color: colors.text, fontFamily: serif, textAlign: 'center' }}>{title}</Text>
      {subtitle ? <Text style={{ color: colors.body, textAlign: 'center', fontSize: 15, lineHeight: 21 }}>{subtitle}</Text> : null}
    </View>
  );
}

export function Button({ title, onPress, variant = 'primary', loading, disabled, style }: {
  title: string; onPress: () => void; variant?: 'primary' | 'ghost' | 'danger'; loading?: boolean; disabled?: boolean; style?: ViewStyle;
}) {
  const bg = variant === 'primary' ? colors.primary : variant === 'danger' ? colors.danger : '#fff';
  const fg = variant === 'ghost' ? colors.primary : '#fff';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [s.btn, { backgroundColor: pressed && variant === 'primary' ? colors.primaryDark : bg, opacity: disabled ? 0.5 : pressed ? 0.9 : 1, borderWidth: variant === 'ghost' ? 1.5 : 0, borderColor: colors.primary }, style]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '800', fontSize: 16 }}>{title}</Text>}
    </Pressable>
  );
}

export const Card = ({ children, style }: { children: ReactNode; style?: ViewStyle }) => <View style={[s.card, style]}>{children}</View>;

/** A text field you can clearly see: white fill, dark 1.5px border, red when focused, big text, label above. */
export function Input({ label, hint, error, style, ...p }: TextInputProps & { label: string; hint?: string; error?: string }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>{label}</Text>
      <TextInput
        {...p}
        accessibilityLabel={label}
        onFocus={(e) => { setFocus(true); p.onFocus?.(e); }}
        onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
        placeholderTextColor="#8A8585"
        selectionColor={colors.primary}
        style={[{
          backgroundColor: '#fff', color: colors.text, fontSize: 17, minHeight: 54, paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius,
          borderWidth: focus ? 2 : 1.5, borderColor: error ? colors.danger : focus ? colors.primary : colors.inputBorder,
        }, style]}
      />
      {error ? <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '600' }}>{error}</Text> : hint ? <Text style={{ color: colors.muted, fontSize: 13 }}>{hint}</Text> : null}
    </View>
  );
}

/** Logo that pulses while data loads (same idea as the website's loading skeleton). */
export function LogoLoader({ label = 'Loading…' }: { label?: string }) {
  const v = useRef(new Animated.Value(0.45)).current;
  useEffect(() => { const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }), Animated.timing(v, { toValue: 0.45, duration: 700, useNativeDriver: true })])); a.start(); return () => a.stop(); }, [v]);
  return <View style={{ alignItems: 'center', paddingVertical: 48, gap: 12 }} accessibilityLabel={label}><Animated.View style={{ opacity: v }}><LogoMark size={52} /></Animated.View><Text style={{ color: colors.muted }}>{label}</Text></View>;
}

export const ErrorBox = ({ message }: { message: string }) => message ? <View style={{ backgroundColor: '#FEF3F2', borderColor: '#FDA29B', borderWidth: 1, borderRadius: radius, padding: 12 }} accessibilityRole="alert"><Text style={{ color: colors.danger, fontWeight: '700' }}>{message}</Text></View> : null;

/** A scrolling page with the warm paper background, a serif title and pull-to-refresh. */
export function Screen({ title, subtitle, children, onRefresh, refreshing, right }: { title?: string; subtitle?: string; children: ReactNode; onRefresh?: () => void; refreshing?: boolean; right?: ReactNode }) {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} /> : undefined}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 26, fontWeight: '800', color: colors.text, fontFamily: serif }}>{title}</Text>
            {subtitle ? <Text style={{ color: colors.body, marginTop: 2 }}>{subtitle}</Text> : null}
          </View>
          {right}
        </View>
      ) : null}
      {children}
    </ScrollView>
  );
}

export const SectionTitle = ({ children }: { children: ReactNode }) => <Text style={{ fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.8, textTransform: 'uppercase', marginTop: 6 }}>{children}</Text>;

const tones = { good: ['#ECFDF3', '#067647'], warn: ['#FFFAEB', '#B54708'], bad: ['#FEF3F2', '#B42318'], neutral: ['#F2F0F0', '#4F4F4F'] } as const;
export const Badge = ({ text, tone = 'neutral' }: { text: string; tone?: keyof typeof tones }) => (
  <View style={{ backgroundColor: tones[tone][0], borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' }}><Text style={{ color: tones[tone][1], fontWeight: '800', fontSize: 12 }}>{text}</Text></View>
);

export const Row = ({ label, value, bold, tone }: { label: string; value: string; bold?: boolean; tone?: 'bad' | 'good' }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, gap: 12 }}>
    <Text style={{ color: bold ? colors.text : colors.body, fontWeight: bold ? '800' : '400', flex: 1 }}>{label}</Text>
    <Text style={{ color: tone === 'bad' ? colors.danger : tone === 'good' ? colors.ok : colors.text, fontWeight: bold ? '800' : '600', fontVariant: ['tabular-nums'] }}>{value}</Text>
  </View>
);
export const Divider = () => <View style={{ height: 1, backgroundColor: colors.border }} />;

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius, borderWidth: 1.5, borderColor: selected ? colors.primary : colors.inputBorder, backgroundColor: selected ? colors.primaryTint : '#fff' }}>
      <Text style={{ color: selected ? colors.primaryDark : colors.text, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

/** Pick a date with ‹ › steps (no typing needed). */
export function DateField({ label, value, onChange, shown }: { label: string; value: string; onChange: (v: string) => void; shown: string }) {
  const step = (n: number) => onChange(addDaysIso(value, n));
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: colors.inputBorder, borderRadius: radius, backgroundColor: '#fff', minHeight: 54 }}>
        <Pressable onPress={() => step(-1)} accessibilityLabel="Previous day" style={{ width: 52, alignItems: 'center', justifyContent: 'center', height: 54 }}><Text style={{ fontSize: 26, color: colors.primary, fontWeight: '800' }}>‹</Text></Pressable>
        <Text style={{ flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.text }}>{shown}</Text>
        <Pressable onPress={() => step(1)} accessibilityLabel="Next day" style={{ width: 52, alignItems: 'center', justifyContent: 'center', height: 54 }}><Text style={{ fontSize: 26, color: colors.primary, fontWeight: '800' }}>›</Text></Pressable>
      </View>
    </View>
  );
}
const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const s = StyleSheet.create({
  btn: { minHeight: 52, borderRadius: radius, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  card: { backgroundColor: colors.card, borderRadius: 10, padding: 16, borderWidth: 1, borderColor: colors.border, ...shadow },
});
