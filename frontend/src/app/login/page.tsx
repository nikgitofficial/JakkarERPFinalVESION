"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Logo, LogoMark } from "@/components/Logo";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

function LoginForm() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFields({});
    try {
      await api("/auth/login", { method: "POST", body: { email, password } });
      router.replace(next && next.startsWith("/") ? next : "/dashboard");
    } catch (err) {
      const e = err as ApiError;
      setError(e.fields ? null : e.message);
      setFields(e.fields ?? {});
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-5" noValidate>
      <div>
        <LogoMark className="mb-4 h-12 w-12 lg:hidden" />
        <h1 className="font-serif text-3xl font-bold">Sign in</h1>
        <p className="mt-1 text-sm text-ink-soft">Use the account your administrator created for you.</p>
      </div>
      {error && <ErrorNote message={error} />}
      <Field label="Email" error={fields.email}>
        <Input type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" error={fields.password}>
        <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Button type="submit" loading={busy} className="w-full py-2.5">Sign in</Button>
      <Link href="/forgot-password" className="block text-center text-sm font-bold text-teal-700">Forgot your password?</Link>
    </form>
  );
}

const steps = ["Order", "Deliver", "Invoice", "Collect"];

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden flex-col justify-between bg-navy p-12 text-white lg:flex">
        <Logo />
        <div>
          <h2 className="max-w-md font-serif text-4xl font-bold leading-tight">
            Enter it once. It follows the goods all the way to the collection.
          </h2>
          <ol className="mt-10 flex max-w-md items-center">
            {steps.map((s, i) => (
              <li key={s} className="flex flex-1 items-center last:flex-none">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-xs font-bold ${i % 2 ? "bg-teal text-white" : "bg-white text-navy"}`}>{s}</span>
                {i < steps.length - 1 && <span className="h-px flex-1 bg-white/30" />}
              </li>
            ))}
          </ol>
        </div>
        <p className="text-sm text-white/50">JakkarERP.</p>
      </section>
      <section className="grid place-items-center px-6 py-12">
        <Suspense><LoginForm /></Suspense>
      </section>
    </div>
  );
}
