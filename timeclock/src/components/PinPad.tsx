import { Pressable, Text, Vibration, View } from 'react-native';
import { colors } from './ui';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'] as const;

/** Our own number pad: the phone keyboard never opens and the PIN is never shown. */
export function PinPad({ length, value, onChange, disabled }: { length: number; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  function press(k: string) {
    if (disabled) return;
    Vibration.vibrate(8);
    if (k === '⌫') return onChange(value.slice(0, -1));
    if (value.length < length) onChange(value + k);
  }
  return (
    <View style={{ alignItems: 'center', gap: 22 }}>
      <View style={{ flexDirection: 'row', gap: 14 }} accessibilityLabel={`${value.length} of ${length} digits entered`}>
        {Array.from({ length }, (_, i) => (
          <View key={i} style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.primary, backgroundColor: i < value.length ? colors.primary : 'transparent' }} />
        ))}
      </View>
      <View style={{ width: 288, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 }}>
        {KEYS.map((k, i) => k === '' ? <View key={i} style={{ width: 88, height: 68 }} /> : (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={k === '⌫' ? 'Delete' : k}
            onPress={() => press(k)}
            disabled={disabled}
            style={({ pressed }) => ({ width: 88, height: 68, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.primaryTint : '#fff', borderWidth: 1.5, borderColor: pressed ? colors.primary : colors.inputBorder, opacity: disabled ? 0.5 : 1 })}
          >
            <Text style={{ fontSize: 28, fontWeight: '700', color: colors.text }}>{k}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
