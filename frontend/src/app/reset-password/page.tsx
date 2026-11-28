"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { LogoMark } from "@/components/Logo";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

function Form() {
  const token = useSearchParams().get("token") ?? "";
  const [pw, setPw] = useState(""); const [pw2, setPw2] = useState(""); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (pw.length < 10) return setError("Use at least 10 characters");
    if (pw !== pw2) return setError("The two passwords don't match");
    setBusy(true);
    try { await api("/auth/reset", { method: "POST", body: { token, password: pw } }); setDone(true); } catch (x) { const a = x as ApiError; setError(a.fields ? Object.values(a.fields)[0] : a.message); }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-5" noValidate>
      <LogoMark className="mb-2 h-12 w-12" />
      <h1 className="font-serif text-3xl font-bold">Choose a new password</h1>
      {done ? <><p className="text-sm text-ink-soft">Your password is changed. You were signed out everywhere, so sign in with the new one.</p><Link href="/login" className="block text-center text-sm font-bold text-teal-700">Go to sign in</Link></> : (
        <>
          {error && <ErrorNote message={error} />}
          <Field label="New password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Repeat the password"><Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <Button type="submit" loading={busy} className="w-full py-2.5">Change password</Button>
          <Link href="/forgot-password" className="block text-center text-sm text-ink-soft">Need a new link?</Link>
        </>)}
    </form>
  );
}
export default function ResetPasswordPage() { return <div className="grid min-h-screen place-items-center px-6 py-12"><Suspense><Form /></Suspense></div>; }
