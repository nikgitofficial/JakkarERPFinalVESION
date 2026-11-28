"use client";
import { LogoLoader } from "@/components/ui";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "./api";

export type Role = "admin" | "procurement" | "warehouse" | "sales" | "logistics" | "finance" | "management" | "hr";
export interface User { id: string; email: string; name: string; role: Role }

interface Ctx { user: User; logout: () => Promise<void>; can: (...roles: Role[]) => boolean }
const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    api<{ user: User }>("/auth/me").then((r) => setUser(r.user)).catch(() => router.replace("/login"));
  }, [router]);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }, [router]);

  if (!user) {
    return (
      <div className="grid min-h-screen place-items-center bg-paper">
        <div className="flex flex-col items-center gap-4"><LogoLoader size="lg" label="Loading your workspace" /><div className="text-sm font-bold text-ink-soft">Loading your workspace…</div></div>
      </div>
    );
  }
  const can = (...roles: Role[]) => user.role === "admin" || roles.includes(user.role);
  return <AuthCtx.Provider value={{ user, logout, can }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth must be used inside AuthProvider");
  return c;
};
