import { Redirect } from 'expo-router';
import { useDevice } from '../src/store/device';

/** "/" sends the phone to the setup screen the first time, then straight to the clock. */
export default function Entry() {
  const hydrated = useDevice((s) => s.hydrated);
  const device = useDevice((s) => s.device);
  if (!hydrated) return null;
  return <Redirect href={device ? '/clock' : '/setup'} />;
}
