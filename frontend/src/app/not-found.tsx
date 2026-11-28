import Link from "next/link";

export default function NotFound() {
  return (
    <div className="grid min-h-screen place-items-center px-6">
      <div className="max-w-md text-center">
        <h1 className="font-serif text-3xl font-bold">Page not found</h1>
        <p className="mt-2 text-sm text-ink-soft">That page doesn't exist, or the link is out of date.</p>
        <Link href="/dashboard" className="mt-6 inline-block rounded-lg bg-teal px-4 py-2 text-sm font-bold text-white hover:bg-teal-700">Go to the dashboard</Link>
      </div>
    </div>
  );
}
