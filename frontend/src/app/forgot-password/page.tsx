"use client";
import Link from "next/link";
import { useState } from "react";
import { LogoMark } from "@/components/Logo";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState(""); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api("/auth/forgot", { method: "POST", body: { email } }); setDone(true); } catch (x) { setError((x as ApiError).fields ? "Enter a valid email" : (x as ApiError).message); }
    setBusy(false);
  }
  return (
    <div className="grid min-h-screen place-items-center px-6 py-12">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5" noValidate>
        <LogoMark className="mb-2 h-12 w-12" />
        <h1 className="font-serif text-3xl font-bold">Forgot your password?</h1>
        {done ? <p className="text-sm text-ink-soft">If that email has an account, a reset link is on its way. It works once and expires in 1 hour. Check your spam folder if it doesn't arrive.</p> : (
          <>
            <p className="text-sm text-ink-soft">Enter your work email and we'll send you a link to choose a new password.</p>
            {error && <ErrorNote message={error} />}
            <Field label="Email"><Input type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Button type="submit" loading={busy} className="w-full py-2.5">Send reset link</Button>
          </>)}
        <Link href="/login" className="block text-center text-sm font-bold text-teal-700">Back to sign in</Link>
      </form>
    </div>
  );
}
