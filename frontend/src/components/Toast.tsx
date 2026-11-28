"use client";
import clsx from "clsx";
import { CheckCircle2, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useState } from "react";

interface Item { id: number; text: string; tone: "good" | "bad" }
const Ctx = createContext<(text: string, tone?: Item["tone"]) => void>(() => undefined);
let next = 1;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const push = useCallback((text: string, tone: Item["tone"] = "good") => {
    const id = next++;
    setItems((l) => [...l, { id, text, tone }]);
    setTimeout(() => setItems((l) => l.filter((i) => i.id !== id)), 5000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={clsx("pointer-events-auto flex items-start gap-2 rounded-lg border bg-white px-4 py-3 text-sm font-bold shadow-pop",
            i.tone === "good" ? "border-logistics/30" : "border-red-200")}>
            {i.tone === "good" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-logistics" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden />}
            <span>{i.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
