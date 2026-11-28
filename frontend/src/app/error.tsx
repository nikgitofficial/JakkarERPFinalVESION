"use client";
import { useEffect } from "react";

export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="grid min-h-screen place-items-center px-6">
      <div className="max-w-md text-center">
        <h1 className="font-serif text-3xl font-bold">Something went wrong</h1>
        <p className="mt-2 text-sm text-ink-soft">The page hit an unexpected problem. Your data is safe. Try again, and if it keeps happening tell your administrator.</p>
        {error.digest && <p className="mt-2 text-xs text-ink-faint">Reference: {error.digest}</p>}
        <button onClick={reset} className="mt-6 rounded-lg bg-teal px-4 py-2 text-sm font-bold text-white hover:bg-teal-700">Try again</button>
      </div>
    </div>
  );
}
