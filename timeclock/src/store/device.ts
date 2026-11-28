import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

const KEY = 'jakkar.timeclock.device';

export interface DeviceInfo { baseUrl: string; deviceKey: string; deviceName: string; company: string }

interface DeviceState {
  device: DeviceInfo | null;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  save: (d: DeviceInfo) => Promise<void>;
  clear: () => Promise<void>;
}

/** The phone's identity (server address + key HR created). Kept in the Keychain / Keystore. */
export const useDevice = create<DeviceState>((set) => ({
  device: null,
  hydrated: false,
  hydrate: async () => {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      set({ device: raw ? (JSON.parse(raw) as DeviceInfo) : null, hydrated: true });
    } catch {
      set({ device: null, hydrated: true });
    }
  },
  save: async (device) => { await SecureStore.setItemAsync(KEY, JSON.stringify(device)); set({ device }); },
  clear: async () => { await SecureStore.deleteItemAsync(KEY); set({ device: null }); },
}));
