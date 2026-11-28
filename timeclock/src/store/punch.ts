import { create } from 'zustand';

/** Hand-over between the PIN screen and the camera screen. Never persisted. */
export interface Pending { ticket: string; kind: 'IN' | 'OUT'; name: string; firstName: string }

interface PunchState { pending: Pending | null; set: (p: Pending | null) => void }
export const usePunch = create<PunchState>((set) => ({ pending: null, set: (pending) => set({ pending }) }));
