const PH_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Manila has no daylight saving
let skew = 0;                              // server time minus phone time, so a wrong phone clock does not matter

export const setServerTime = (iso: string) => { const t = Date.parse(iso); if (!Number.isNaN(t)) skew = t - Date.now(); };
export const nowMs = () => Date.now() + skew;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Philippine wall-clock parts for a moment in time. */
export function phParts(ms: number) {
  const d = new Date(ms + PH_OFFSET_MS);
  const h24 = d.getUTCHours();
  return {
    h24, minutes: d.getUTCMinutes(), seconds: d.getUTCSeconds(),
    h12: h24 % 12 === 0 ? 12 : h24 % 12, ampm: h24 < 12 ? 'AM' : 'PM',
    date: `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`,
  };
}
export const two = (n: number) => String(n).padStart(2, '0');
export const greeting = (h24: number) => (h24 < 12 ? 'Good morning' : h24 < 18 ? 'Good afternoon' : 'Good evening');
