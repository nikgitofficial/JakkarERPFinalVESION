"use client";
import { useEffect } from "react";
import { Button } from "@/components/ui";

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="panel mx-auto mt-10 max-w-lg p-8 text-center" role="alert">
      <h1 className="font-serif text-2xl font-bold">This page couldn't load</h1>
      <p className="mt-2 text-sm text-ink-soft">Something unexpected happened. Nothing was changed. Try again.</p>
      {error.digest && <p className="mt-2 text-xs text-ink-faint">Reference: {error.digest}</p>}
      <Button className="mt-5" onClick={reset}>Try again</Button>
    </div>
  );
}
