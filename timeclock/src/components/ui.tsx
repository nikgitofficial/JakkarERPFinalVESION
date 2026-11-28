import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';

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

const s = StyleSheet.create({
  btn: { minHeight: 52, borderRadius: radius, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  card: { backgroundColor: colors.card, borderRadius: 10, padding: 16, borderWidth: 1, borderColor: colors.border, ...shadow },
});
