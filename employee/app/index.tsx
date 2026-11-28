import { Redirect } from 'expo-router';
import { useSession } from '../src/store/session';

export default function Entry() {
  const hydrated = useSession((s) => s.hydrated);
  const token = useSession((s) => s.token);
  if (!hydrated) return null;
  return <Redirect href={token ? '/(tabs)' : '/login'} />;
}
