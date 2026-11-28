import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { SlipRow } from '../../src/api/client';
import { Card, ErrorBox, LogoLoader, Screen, colors, serif } from '../../src/components/ui';
import { peso, range, shortDate } from '../../src/lib/format';
import { useLoad } from '../../src/lib/useLoad';

export default function Payslips() {
  const { data, error, refreshing, reload } = useLoad<{ items: SlipRow[] }>('/payslips');
  return (
    <Screen title="Payslips" subtitle="Shown after HR finalizes the payroll run." onRefresh={reload} refreshing={refreshing}>
      {!data ? (error ? <ErrorBox message={error} /> : <LogoLoader />) : data.items.length === 0 ? <Card><Text style={{ color: colors.body }}>No payslips yet.</Text></Card> : data.items.map((s) => (
        <Pressable key={s.id} onPress={() => router.push({ pathname: '/payslip/[id]', params: { id: s.id } })} accessibilityRole="button">
          <Card style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ fontWeight: '800', color: colors.text }}>{s.period_no}</Text><Text style={{ color: colors.muted }}>Paid {shortDate(s.pay_date)}</Text></View>
            <Text style={{ color: colors.body }}>{range(s.date_from, s.date_to)}</Text>
            <Text style={{ fontSize: 24, fontWeight: '800', color: colors.primary, fontFamily: serif }}>{peso(s.net)}</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>Gross {peso(s.gross)} · Deductions {peso(s.total_deductions)}</Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
