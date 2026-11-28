import { useDevice } from '../store/device';

export class ApiError extends Error {
  constructor(public status: number, message: string, public isNetwork = false) { super(message); }
}

const TIMEOUT_MS = 30_000;

/** The server writes errors as { error: "message" }. */
async function call<T>(base: string, key: string, path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}/api/timeclock${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-device-key': key },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch {
    throw new ApiError(0, 'No connection to the server. Check the Wi-Fi or mobile data and try again.', true);
  } finally {
    clearTimeout(timer);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as { error?: string }).error ?? (res.status >= 500 ? 'The server had a problem. Try again.' : 'Something went wrong');
    throw new ApiError(res.status, msg);
  }
  return json as T;
}

export interface PingResult { ok: true; device: string; company: string; serverTime: string }
export interface IdentifyResult { ticket: string; kind: 'IN' | 'OUT'; name: string; firstName: string; last: { kind: 'IN' | 'OUT'; at: string } | null; serverTime: string }
export interface PunchResult { id: string; kind: 'IN' | 'OUT'; at: string; time: string; name: string; duplicate: boolean; lateMinutes: number; workedHours: number | null; applied: boolean; note: string | null }

/** Used on the setup screen, before the device is saved. */
export const checkDevice = (base: string, key: string) => call<PingResult>(base, key, '/ping', 'GET');

function current() {
  const d = useDevice.getState().device;
  if (!d) throw new ApiError(401, 'This phone is not set up yet');
  return d;
}
const withDevice = async <T>(path: string, method: 'GET' | 'POST', body?: unknown) => {
  const d = current();
  try {
    return await call<T>(d.baseUrl, d.deviceKey, path, method, body);
  } catch (e) {
    // HR switched this phone off or deleted its key: go back to the setup screen.
    if (e instanceof ApiError && e.status === 401 && /not set up as a time clock/i.test(e.message)) await useDevice.getState().clear();
    throw e;
  }
};

export const timeclock = {
  ping: () => withDevice<PingResult>('/ping', 'GET'),
  identify: (pin: string) => withDevice<IdentifyResult>('/identify', 'POST', { pin }),
  punch: (ticket: string, photo: string) => withDevice<PunchResult>('/punch', 'POST', { ticket, photo }),
};
