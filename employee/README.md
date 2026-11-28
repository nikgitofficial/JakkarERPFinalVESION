# Jakkar Staff (Expo)

Employee app: sign in, see payslips, days present, leave credits, apply for leave, send a notice of absence.

## Before anyone can sign in
1. Backend: `npm run db:migrate` (migration 027), start it, allow port 4000 in Windows Firewall.
2. In the ERP web, each employee needs a **work email** (Personal tab) and a **PIN** (Employment tab → Create PIN).
   The email is the username; the 6-digit PIN is the password (the same PIN as the time clock). Resetting the PIN signs the phone out.
3. Payslips show only after HR **finalizes** the payroll run.

## Run
`npm install`, then `npx expo start -c`, open on the phone (same Wi-Fi). On the sign-in screen enter the server address (e.g. `http://192.168.1.84:4000`), email and PIN.
Copy `.env.example` to `.env` to pre-fill the server address.

Sign-in is limited to 5 wrong tries per email in 15 minutes. Employee sign-ins cannot be used on the ERP website and vice versa.
