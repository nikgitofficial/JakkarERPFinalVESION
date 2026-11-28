# Jakkar Time Clock (Expo)

Phone app for staff to time in / out with a 6-digit PIN and a photo.

## Run
1. Backend: `npm run db:migrate` (migration 023), start it, allow port 4000 in Windows Firewall.
2. In the ERP web: **HR → Time Clock Phones → Add phone**, copy the setup key (shown once).
3. In HR → Employees → Employment tab → **Create PIN** for each employee.
4. Here: `npm install`, `npx expo start`, open on the phone (same Wi‑Fi). Enter the server URL (e.g. `http://192.168.1.84:4000`) and the setup key.

Photos go to Vercel Blob (private store) when `BLOB_READ_WRITE_TOKEN` is set in the backend `.env`; otherwise to `backend/uploads/timeclock/`.
Long-press the company name for 2 seconds to unlink the phone (needs the setup key).
The app is online-only: punches cannot be saved without a connection.
