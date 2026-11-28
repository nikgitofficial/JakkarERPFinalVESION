import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { Me } from '../../src/api/client';
import { Badge, Button, Card, ErrorBox, LogoLoader, Screen, SectionTitle, colors, serif } from '../../src/components/ui';
import { longDate, peso, shortDate, time12 } from '../../src/lib/format';
import { useLoad } from '../../src/lib/useLoad';

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

export default function Home() {
  const { data, error, refreshing, reload } = useLoad<Me>('/me');
  if (!data) return <Screen onRefresh={reload} refreshing={refreshing}>{error ? <ErrorBox message={error} /> : <LogoLoader />}</Screen>;
  const { employee: e, attendanceToday: a, pending, latestPayslip: p } = data;
  const status = !a ? { t: 'No time-in yet', tone: 'neutral' as const } : a.status === 'PRESENT' ? { t: a.time_out ? 'Timed out' : 'Timed in', tone: 'good' as const } : { t: a.status.replace('_', ' ').toLowerCase(), tone: 'warn' as const };
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <View>
        <Text style={{ color: colors.body }}>{greet()},</Text>
        <Text style={{ fontSize: 28, fontWeight: '800', color: colors.text, fontFamily: serif }}>{e.first_name}</Text>
        <Text style={{ color: colors.muted, marginTop: 2 }}>{[e.position_name, e.department_name].filter(Boolean).join(' · ') || e.employee_no}</Text>
      </View>
      <Card style={{ gap: 8 }}>
        <Text style={{ color: colors.muted, fontWeight: '700' }}>{longDate(data.today)}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Badge text={status.t[0].toUpperCase() + status.t.slice(1)} tone={status.tone} />
          {a && a.late_minutes > 0 ? <Badge text={`Late ${a.late_minutes} min`} tone="warn" /> : null}
        </View>
        <View style={{ flexDirection: 'row', gap: 24, marginTop: 4 }}>
          <View><Text style={{ color: colors.muted, fontSize: 12 }}>Time in</Text><Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>{time12(a?.time_in ?? null)}</Text></View>
          <View><Text style={{ color: colors.muted, fontSize: 12 }}>Time out</Text><Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>{time12(a?.time_out ?? null)}</Text></View>
        </View>
        {e.shift_start && e.shift_end ? <Text style={{ color: colors.muted, fontSize: 13 }}>Shift {time12(e.shift_start)} – {time12(e.shift_end)}</Text> : null}
      </Card>

      <SectionTitle>Latest payslip</SectionTitle>
      {p ? (
        <Pressable onPress={() => router.push({ pathname: '/payslip/[id]', params: { id: p.id } })} accessibilityRole="button">
          <Card style={{ gap: 4 }}>
            <Text style={{ color: colors.muted }}>{p.period_no} · paid {shortDate(p.pay_date)}</Text>
            <Text style={{ fontSize: 30, fontWeight: '800', color: colors.primary, fontFamily: serif }}>{peso(p.net)}</Text>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>View details ›</Text>
          </Card>
        </Pressable>
      ) : <Card><Text style={{ color: colors.body }}>Your payslips appear here once HR finalizes a payroll run.</Text></Card>}

      <SectionTitle>Quick actions</SectionTitle>
      <View style={{ gap: 10 }}>
        <Button title="Apply for leave" onPress={() => router.push('/apply-leave')} />
        <Button title="Send a notice of absence" variant="ghost" onPress={() => router.push('/notice')} />
      </View>
      {pending.leave + pending.notices > 0 && <Text style={{ color: colors.muted, textAlign: 'center' }}>{pending.leave ? `${pending.leave} leave request${pending.leave > 1 ? 's' : ''} waiting for approval. ` : ''}{pending.notices ? `${pending.notices} notice${pending.notices > 1 ? 's' : ''} not yet seen by HR.` : ''}</Text>}
    </Screen>
  );
}
