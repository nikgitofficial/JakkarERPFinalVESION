import { useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import type { Slip } from '../../src/api/client';
import { Card, Divider, ErrorBox, LogoLoader, Row, Screen, SectionTitle, colors, serif } from '../../src/components/ui';
import { peso, range, shortDate } from '../../src/lib/format';
import { useLoad } from '../../src/lib/useLoad';

export default function PayslipDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error } = useLoad<{ payslip: Slip; lines: { kind: string; label: string; amount: number }[] }>(`/payslips/${id}`);
  if (!data) return <Screen>{error ? <ErrorBox message={error} /> : <LogoLoader />}</Screen>;
  const s = data.payslip;
  const earn = (label: string, v: number) => (v ? <Row label={label} value={peso(v)} /> : null);
  const ded = (label: string, v: number) => (v ? <Row label={label} value={`− ${peso(v)}`} /> : null);
  return (
    <Screen>
      <Card style={{ alignItems: 'center', gap: 4 }}>
        <Text style={{ color: colors.muted }}>{s.period_no} · {range(s.date_from, s.date_to)}</Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>Pay date {shortDate(s.pay_date)}</Text>
        <Text style={{ color: colors.body, marginTop: 8 }}>Take-home pay</Text>
        <Text style={{ fontSize: 38, fontWeight: '800', color: colors.primary, fontFamily: serif }}>{peso(s.net)}</Text>
      </Card>
      <SectionTitle>Attendance this period</SectionTitle>
      <Card>
        <Row label="Days worked" value={String(s.days_worked)} />
        {s.leave_days ? <Row label="Paid leave days" value={String(s.leave_days)} /> : null}
        {s.absent_days ? <Row label="Absent days" value={String(s.absent_days)} tone="bad" /> : null}
        {s.late_minutes ? <Row label="Late / undertime (min)" value={String(s.late_minutes)} /> : null}
        {s.ot_hours ? <Row label="Overtime hours" value={String(s.ot_hours)} /> : null}
      </Card>
      <SectionTitle>Earnings</SectionTitle>
      <Card>
        {earn('Basic pay', s.basic_pay)}{earn('Overtime', s.overtime_pay)}{earn('Holiday / rest day premium', s.premium_pay)}{earn('Allowance', s.allowance)}{earn('Other earnings', s.other_earnings)}
        {data.lines.filter((l) => l.kind === 'EARNING').map((l, i) => <Row key={`e${i}`} label={l.label} value={peso(l.amount)} />)}
        <Divider /><Row label="Gross pay" value={peso(s.gross)} bold />
      </Card>
      <SectionTitle>Deductions</SectionTitle>
      <Card>
        {ded('Absences', s.absence_deduction)}{ded('Late / undertime', s.late_deduction)}{ded('SSS', s.sss)}{ded('PhilHealth', s.philhealth)}{ded('Pag-IBIG', s.pagibig)}{ded('Withholding tax', s.tax)}{ded('Other deductions', s.other_deductions)}
        {data.lines.filter((l) => l.kind === 'DEDUCTION').map((l, i) => <Row key={`d${i}`} label={l.label} value={`− ${peso(l.amount)}`} />)}
        <Divider /><Row label="Total deductions" value={`− ${peso(s.total_deductions)}`} bold />
      </Card>
      <View style={{ height: 4 }} />
    </Screen>
  );
}
