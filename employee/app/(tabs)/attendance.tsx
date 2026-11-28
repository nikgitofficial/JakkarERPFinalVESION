import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Attendance, Day } from '../../src/api/client';
import { Badge, Card, ErrorBox, LogoLoader, Screen, colors, serif } from '../../src/components/ui';
import { addMonths, dayLabel, monthLabel, time12 } from '../../src/lib/format';
import { useLoad } from '../../src/lib/useLoad';

function Stat({ n, label, tone }: { n: string | number; label: string; tone?: string }) {
  return <View style={{ flex: 1, alignItems: 'center' }}><Text style={{ fontSize: 24, fontWeight: '800', color: tone ?? colors.text, fontFamily: serif }}>{n}</Text><Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>{label}</Text></View>;
}

function DayRow({ d }: { d: Day }) {
  const l = dayLabel(d.date);
  let badge: { t: string; tone: 'good' | 'bad' | 'warn' | 'neutral' } | null = null;
  if (d.status === 'PRESENT') badge = d.late_minutes > 0 ? { t: `Late ${d.late_minutes}m`, tone: 'warn' } : { t: 'Present', tone: 'good' };
  else if (d.status === 'ABSENT') badge = { t: 'Absent', tone: 'bad' };
  else if (d.status === 'LEAVE_PAID') badge = { t: 'Paid leave', tone: 'neutral' };
  else if (d.status === 'LEAVE_UNPAID') badge = { t: 'Unpaid leave', tone: 'neutral' };
  else if (d.holiday) badge = { t: d.holiday_name ?? 'Holiday', tone: 'neutral' };
  else if (d.rest) badge = { t: 'Rest day', tone: 'neutral' };
  const quiet = !d.status && (d.rest || d.holiday);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, opacity: quiet ? 0.65 : 1 }}>
      <View style={{ width: 44, alignItems: 'center' }}><Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>{l.dow}</Text><Text style={{ fontSize: 20, fontWeight: '800', color: colors.text }}>{l.num}</Text></View>
      <View style={{ flex: 1, gap: 2 }}>
        {d.status === 'PRESENT' ? <Text style={{ color: colors.text, fontWeight: '600' }}>{time12(d.time_in)} – {time12(d.time_out)}</Text> : <Text style={{ color: colors.muted }}>{d.status ? '' : quiet ? '' : 'No record'}</Text>}
        {d.status === 'PRESENT' && (d.worked_hours || d.ot_hours) ? <Text style={{ color: colors.muted, fontSize: 12 }}>{d.worked_hours ? `${d.worked_hours} h` : ''}{d.ot_hours ? ` · OT ${d.ot_hours} h` : ''}</Text> : null}
      </View>
      {badge ? <Badge text={badge.t} tone={badge.tone} /> : null}
    </View>
  );
}

export default function AttendanceScreen() {
  const [month, setMonth] = useState<string | null>(null);
  const { data, error, refreshing, reload } = useLoad<Attendance>(`/attendance${month ? `?month=${month}` : ''}`);
  const cur = month ?? data?.month ?? null;
  const nav = (n: number) => cur && setMonth(addMonths(cur, n));
  return (
    <Screen title="Attendance" subtitle="Days you were present, late or absent." onRefresh={reload} refreshing={refreshing}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => nav(-1)} accessibilityLabel="Previous month" style={{ padding: 12 }}><Text style={{ fontSize: 28, color: colors.primary, fontWeight: '800' }}>‹</Text></Pressable>
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text, fontFamily: serif }}>{cur ? monthLabel(cur) : ' '}</Text>
        <Pressable onPress={() => nav(1)} accessibilityLabel="Next month" style={{ padding: 12 }}><Text style={{ fontSize: 28, color: colors.primary, fontWeight: '800' }}>›</Text></Pressable>
      </View>
      {!data ? (error ? <ErrorBox message={error} /> : <LogoLoader />) : (
        <>
          <Card style={{ flexDirection: 'row' }}>
            <Stat n={data.totals.present} label="Days present" tone={colors.ok} />
            <Stat n={data.totals.absent} label="Absent" tone={data.totals.absent ? colors.danger : undefined} />
            <Stat n={data.totals.leave} label="On leave" />
            <Stat n={data.totals.lateMinutes} label="Late / under (min)" tone={data.totals.lateMinutes ? colors.warn : undefined} />
          </Card>
          <Card style={{ paddingVertical: 6 }}>
            {data.days.map((d, i) => <View key={d.date} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}><DayRow d={d} /></View>)}
          </Card>
        </>
      )}
    </Screen>
  );
}
