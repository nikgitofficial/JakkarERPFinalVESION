# Go-live checklist

Work through it top to bottom. Do a full dry run on a test database first.

## 1. Secrets (backend `.env` on the server, never in git)
| Variable | What to put |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Neon connection string (`?sslmode=require`) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | two different random strings, 48+ characters (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
| `TIMECLOCK_SECRET` | another random string. **Never change it after PINs exist**, or every PIN stops working |
| `WEB_ORIGIN` | the exact web address, e.g. `https://erp.yourcompany.com` |
| `BLOB_READ_WRITE_TOKEN`, `BLOB_ACCESS=private` | Vercel Blob token, so time clock photos are kept off the server disk |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | your mail server, so "Forgot your password?" can email reset links. Empty = links are only written to the server log |
| `APP_URL` | the public web address used in those email links (defaults to the first `WEB_ORIGIN`) |
| `ERROR_WEBHOOK_URL` | optional Slack / Discord / Teams incoming webhook that gets a message when a new server error appears |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | only for the first seed. Change the password after the first login |

Frontend: set `API_ORIGIN` to the backend's HTTPS address.

## 2. Deploy
1. Backend: `npm ci && npm run build`, then `npm run db:migrate:prod` and (first time only) `npm run db:seed:prod`, then run `npm run start:prod` under a process manager (pm2, systemd, or your host's own).
2. Frontend: `npm ci && npm run build && npm start` (or deploy to Vercel).
3. Put both behind **HTTPS**. The phone apps send PINs, so use `https://` in the server address (Android's plain-http allowance is for testing only).
4. Run `npm run db:migrate:prod` again after every update that adds a migration (latest is 033).

## 3. Data safety
- Turn on Neon backups / point-in-time restore. Restore one backup into a test branch to prove it works.
- Keep a copy of the `.env` values in a password manager.

## 4. Phone apps
- Time clock and employee apps: `npm install`, then `npx eas build --profile preview --platform android` (APK for staff) or `production`. Set `EXPO_PUBLIC_API_URL` to your HTTPS address first.
- HR: Time Clock Phones → add each phone and copy its setup key. Each employee needs a work email, and a PIN created by HR.

## 5. Security checks
- `npm audit` in `backend/` and `frontend/`. Fix what applies (`npm audit fix`; test before `--force`).
- Change the seeded admin password, then create named accounts for HR, accounting and management and give each only its role.
- Confirm `https://your-domain/api/health` works and that HTTP redirects to HTTPS.

## 6. Pilot before relying on it
- Run one real payroll period in parallel with your current method and compare every payslip. Have HR or your accountant confirm the SSS, PhilHealth, Pag-IBIG and tax amounts and the holiday-pay rules.
- Enter opening stock and balances, then run a stock count and compare it with the stock card.
- Pick one person to report problems and keep a short list for the next update.

## After go-live
- **System errors** (Admin menu) lists server errors grouped by cause. Check it daily at first. For uptime alerts, point a free monitor (UptimeRobot, Better Stack) at `https://your-domain/api/health`.
- **Payroll in the books:** after HR finalizes a run, HR or Finance clicks **Post to books** on the run. 13th month and final pay are under HR → 13th Month & Final Pay and post the same way.
- The books record the employee share only. The employer share of SSS / PhilHealth / Pag-IBIG is not computed or posted yet.
