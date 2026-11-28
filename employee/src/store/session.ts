import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

const TOKEN = 'jakkar.staff.token';
const BASE = 'jakkar.staff.base';

interface SessionState {
  baseUrl: string;
  token: string | null;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setBase: (b: string) => Promise<void>;
  signIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
}

/** The server address is remembered; the sign-in token lives in the Keychain / Keystore and is dropped on sign out. */
export const useSession = create<SessionState>((set) => ({
  baseUrl: '', token: null, hydrated: false,
  hydrate: async () => {
    try {
      const [token, baseUrl] = await Promise.all([SecureStore.getItemAsync(TOKEN), SecureStore.getItemAsync(BASE)]);
      set({ token, baseUrl: baseUrl ?? '', hydrated: true });
    } catch { set({ hydrated: true }); }
  },
  setBase: async (baseUrl) => { await SecureStore.setItemAsync(BASE, baseUrl); set({ baseUrl }); },
  signIn: async (token) => { await SecureStore.setItemAsync(TOKEN, token); set({ token }); },
  signOut: async () => { await SecureStore.deleteItemAsync(TOKEN).catch(() => undefined); set({ token: null }); },
}));
