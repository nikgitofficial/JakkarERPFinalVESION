import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api, ApiError } from '../api/client';

/** Loads a GET endpoint every time the screen comes into view; pull-to-refresh calls reload(). */
export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api<T>(path)); setError(''); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load'); }
  }, [path]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const reload = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  return { data, error, refreshing, reload, load };
}
