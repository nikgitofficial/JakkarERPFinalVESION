import { Alert, Text } from 'react-native';
import type { Me } from '../../src/api/client';
import { Button, Card, ErrorBox, LogoLoader, Row, Screen, colors } from '../../src/components/ui';
import { shortDate, time12 } from '../../src/lib/format';
import { useLoad } from '../../src/lib/useLoad';
import { useSession } from '../../src/store/session';

export default function Profile() {
  const { data, error, refreshing, reload } = useLoad<Me>('/me');
  const { baseUrl, signOut } = useSession();
  const e = data?.employee;
  return (
    <Screen title="Profile" onRefresh={reload} refreshing={refreshing}>
      {!e ? (error ? <ErrorBox message={error} /> : <LogoLoader />) : (
        <Card>
          <Row label="Name" value={e.name} /><Row label="Employee no." value={e.employee_no} /><Row label="Email" value={e.email} />
          {e.position_name ? <Row label="Position" value={e.position_name} /> : null}{e.department_name ? <Row label="Department" value={e.department_name} /> : null}
          <Row label="Date hired" value={shortDate(e.date_hired)} />
          {e.shift_start && e.shift_end ? <Row label="Shift" value={`${time12(e.shift_start)} – ${time12(e.shift_end)}`} /> : null}
        </Card>
      )}
      <Text style={{ color: colors.muted, fontSize: 13 }}>Something wrong in your details, or need a new PIN? Ask HR.</Text>
      <Button title="Sign out" variant="ghost" onPress={() => Alert.alert('Sign out?', 'You will need your email and PIN to sign in again.', [{ text: 'Stay signed in', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => signOut() }])} />
      <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>Server {baseUrl}</Text>
    </Screen>
  );
}
