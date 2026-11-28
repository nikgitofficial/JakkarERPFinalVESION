import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { colors, serif } from '../../src/components/ui';

const icon = (name: keyof typeof Ionicons.glyphMap) => ({ color, size }: { color: unknown; size: number }) => <Ionicons name={name} size={size} color={color as string} />;

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: '#fff' }, headerTitleStyle: { color: colors.text, fontFamily: serif, fontWeight: '800' }, headerShadowVisible: false,
      tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, tabBarLabelStyle: { fontWeight: '700', fontSize: 11 }, tabBarStyle: { backgroundColor: '#fff', borderTopColor: colors.border },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen name="payslips" options={{ title: 'Payslips', tabBarIcon: icon('receipt-outline') }} />
      <Tabs.Screen name="attendance" options={{ title: 'Attendance', tabBarIcon: icon('calendar-outline') }} />
      <Tabs.Screen name="leave" options={{ title: 'Leave', tabBarIcon: icon('airplane-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('person-outline') }} />
    </Tabs>
  );
}
