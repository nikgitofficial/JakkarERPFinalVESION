import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { ApiError, api, type Balance, type LeaveReq, type Notice } from '../../src/api/client';
import { Badge, Button, Card, ErrorBox, LogoLoader, Screen, SectionTitle, colors, serif } from '../../src/components/ui';
import { range, shortDate } from '../../src/lib/format';
import { useLoad } from '../../src/lib/useLoad';

const tone = { PENDING: 'warn', APPROVED: 'good', REJECTED: 'bad', CANCELLED: 'neutral' } as const;
const kind = { ABSENT: 'Absent', LATE: 'Late', HALF_DAY: 'Half day' } as const;

export default function Leave() {
  const leave = useLoad<{ year: number; balances: Balance[]; requests: LeaveReq[] }>('/leave');
  const notices = useLoad<{ items: Notice[] }>('/notices');
  const [err, setErr] = useState('');
  const refresh = async () => { await Promise.all([leave.reload(), notices.reload()]); };

  function cancel(r: LeaveReq) {
    Alert.alert('Cancel this request?', `${r.request_no} · ${range(r.date_from, r.date_to)}`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel request', style: 'destructive', onPress: async () => { try { await api(`/leave/${r.id}/cancel`, 'POST', {}); setErr(''); leave.load(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not cancel'); } } },
    ]);
  }

  return (
    <Screen title="Leave" subtitle="Your credits, requests and notices." onRefresh={refresh} refreshing={leave.refreshing || notices.refreshing}>
      <View style={{ gap: 10 }}>
        <Button title="Apply for leave" onPress={() => router.push('/apply-leave')} />
        <Button title="Send a notice of absence" variant="ghost" onPress={() => router.push('/notice')} />
      </View>
      <ErrorBox message={err} />
      {!leave.data ? (leave.error ? <ErrorBox message={leave.error} /> : <LogoLoader />) : (
        <>
          <SectionTitle>Leave credits {leave.data.year}</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {leave.data.balances.map((b) => (
              <Card key={b.id} style={{ width: '48%', gap: 2, padding: 14 }}>
                <Text style={{ color: colors.body, fontWeight: '700' }} numberOfLines={1}>{b.name}</Text>
                <Text style={{ fontSize: 30, fontWeight: '800', color: colors.primary, fontFamily: serif }}>{b.left === null ? '∞' : b.left}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{b.left === null ? 'No yearly limit' : `of ${b.credit} days left`}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{b.used} used{b.pending ? ` · ${b.pending} pending` : ''}{!b.is_paid ? ' · unpaid' : ''}</Text>
              </Card>
            ))}
          </View>
          <SectionTitle>My leave requests</SectionTitle>
          {leave.data.requests.length === 0 ? <Card><Text style={{ color: colors.body }}>No requests yet.</Text></Card> : leave.data.requests.map((r) => (
            <Card key={r.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={{ fontWeight: '800', color: colors.text }}>{r.type_name}</Text><Badge text={r.status[0] + r.status.slice(1).toLowerCase()} tone={tone[r.status]} /></View>
              <Text style={{ color: colors.body }}>{range(r.date_from, r.date_to)} · {r.days} day{r.days === 1 ? '' : 's'}</Text>
              {r.reason ? <Text style={{ color: colors.muted }}>{r.reason}</Text> : null}
              {r.status === 'PENDING' && <Pressable onPress={() => cancel(r)} accessibilityRole="button" style={{ paddingVertical: 6 }}><Text style={{ color: colors.danger, fontWeight: '800' }}>Cancel request</Text></Pressable>}
            </Card>
          ))}
        </>
      )}
      <SectionTitle>Notices of absence</SectionTitle>
      {!notices.data ? (notices.error ? <ErrorBox message={notices.error} /> : null) : notices.data.items.length === 0 ? <Card><Text style={{ color: colors.body }}>You have not sent any notice.</Text></Card> : notices.data.items.map((n) => (
        <Card key={n.id} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={{ fontWeight: '800', color: colors.text }}>{kind[n.kind]} · {shortDate(n.notice_date)}</Text><Badge text={n.status === 'PENDING' ? 'Sent' : 'Seen by HR'} tone={n.status === 'PENDING' ? 'warn' : 'good'} /></View>
          <Text style={{ color: colors.body }}>{n.reason}</Text>
          {n.hr_note ? <Text style={{ color: colors.muted }}>HR: {n.hr_note}</Text> : null}
        </Card>
      ))}
    </Screen>
  );
}
