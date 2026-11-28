import { useSession } from '../store/session';

export class ApiError extends Error {
  constructor(public status: number, message: string, public isNetwork = false) { super(message); }
}
const TIMEOUT_MS = 30_000;

async function call<T>(base: string, token: string | null, path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}/api/ess${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch {
    throw new ApiError(0, 'No connection to the server. Check the Wi-Fi or mobile data and try again.', true);
  } finally { clearTimeout(timer); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const j = json as { error?: string; fields?: Record<string, string> };
    const detail = j.fields ? Object.values(j.fields)[0] : null;
    throw new ApiError(res.status, detail ?? j.error ?? (res.status >= 500 ? 'The server had a problem. Try again.' : 'Something went wrong'));
  }
  return json as T;
}

export const login = (base: string, email: string, pin: string) => call<{ token: string }>(base, null, '/login', 'POST', { email, pin });

/** Signed-in calls. A 401 means the PIN was reset or the account was switched off, so we go back to the sign-in screen. */
export async function api<T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const { baseUrl, token } = useSession.getState();
  try { return await call<T>(baseUrl, token, path, method, body); }
  catch (e) { if (e instanceof ApiError && e.status === 401) await useSession.getState().signOut(); throw e; }
}

export interface Me {
  employee: { id: string; employee_no: string; first_name: string; last_name: string; name: string; email: string; employment_status: string; date_hired: string; shift_start: string | null; shift_end: string | null; department_name: string | null; position_name: string | null };
  today: string;
  attendanceToday: { status: string; time_in: string | null; time_out: string | null; late_minutes: number } | null;
  pending: { leave: number; notices: number };
  latestPayslip: { id: string; period_no: string; pay_date: string; net: number } | null;
}
export interface Day { date: string; rest: boolean; holiday: string | null; holiday_name: string | null; status: string | null; time_in: string | null; time_out: string | null; late_minutes: number; undertime_minutes: number; worked_hours: number | null; ot_hours: number }
export interface Attendance { month: string; days: Day[]; totals: { present: number; absent: number; leave: number; lateMinutes: number; otHours: number; workedHours: number } }
export interface SlipRow { id: string; period_no: string; date_from: string; date_to: string; pay_date: string; gross: number; total_deductions: number; net: number }
export interface Slip { period_no: string; date_from: string; date_to: string; pay_date: string; days_worked: number; absent_days: number; leave_days: number; late_minutes: number; ot_hours: number; basic_pay: number; overtime_pay: number; premium_pay: number; allowance: number; other_earnings: number; gross: number; absence_deduction: number; late_deduction: number; sss: number; philhealth: number; pagibig: number; tax: number; other_deductions: number; total_deductions: number; net: number }
export interface Balance { id: string; code: string; name: string; credit: number; is_paid: boolean; used: number; pending: number; left: number | null }
export interface LeaveReq { id: string; request_no: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; date_from: string; date_to: string; days: number; reason: string | null; type_name: string }
export interface Notice { id: string; notice_no: string; notice_date: string; kind: 'ABSENT' | 'LATE' | 'HALF_DAY'; reason: string; status: 'PENDING' | 'ACKNOWLEDGED'; hr_note: string | null }
