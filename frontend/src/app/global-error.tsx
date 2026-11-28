"use client";

// Last resort when the root layout itself fails, so it can't rely on the app's styles.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, background: "#F7F6F6", color: "#1A1A1A" }}>
        <div style={{ maxWidth: 420, textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 28, margin: 0 }}>Something went wrong</h1>
          <p style={{ color: "#4F4F4F", fontSize: 14 }}>Please reload the page. If this keeps happening, tell your administrator.</p>
          <button onClick={reset} style={{ marginTop: 16, background: "#D00000", color: "#fff", border: 0, borderRadius: 4, padding: "10px 16px", fontWeight: 700, cursor: "pointer" }}>Reload</button>
        </div>
      </body>
    </html>
  );
}
