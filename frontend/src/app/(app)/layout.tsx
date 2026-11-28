import { Suspense } from "react";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import { Shell } from "@/components/Shell";
import { ToastProvider } from "@/components/Toast";
import { AuthProvider } from "@/lib/auth";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AuthProvider><ToastProvider><ConfirmProvider><Suspense fallback={null}><Shell>{children}</Shell></Suspense></ConfirmProvider></ToastProvider></AuthProvider>;
}
