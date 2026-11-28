"use client";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { Button, Modal } from "@/components/ui";

interface Options { title?: string; message: string; confirmLabel?: string; danger?: boolean }
type Ask = (o: Options | string) => Promise<boolean>;
const Ctx = createContext<Ask | null>(null);

/** Replaces window.confirm with an accessible dialog. `await confirm("Delete this draft?")` resolves true or false. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const ask = useCallback<Ask>((o) => new Promise<boolean>((resolve) => {
    resolver.current?.(false);
    resolver.current = resolve;
    setOpts(typeof o === "string" ? { message: o } : o);
  }), []);

  const close = useCallback((answer: boolean) => {
    resolver.current?.(answer);
    resolver.current = null;
    setOpts(null);
  }, []);

  return (
    <Ctx.Provider value={ask}>
      {children}
      {opts && (
        <Modal title={opts.title ?? "Are you sure?"} onClose={() => close(false)}>
          <p className="text-sm text-ink-soft">{opts.message}</p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
            <Button variant={opts.danger ? "danger" : "primary"} onClick={() => close(true)} autoFocus>{opts.confirmLabel ?? "Confirm"}</Button>
          </div>
        </Modal>
      )}
    </Ctx.Provider>
  );
}

export function useConfirm(): Ask {
  const c = useContext(Ctx);
  if (!c) throw new Error("useConfirm must be used inside ConfirmProvider");
  return c;
}
