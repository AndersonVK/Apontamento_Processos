import { useState, useEffect, useCallback } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabase';
import { cacheGet, cacheSet } from '../lib/cache';
import { onQueueChange } from '../lib/sync';

/** Dias anteriores (últimos 14) da equipe que têm movimento e ainda não foram fechados. */
export function useOpenDays(teamId: string | null, refreshKey: string) {
  const [days, setDays] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!teamId) {
      setDays([]);
      return;
    }
    const key = `open_days:${teamId}`;
    const cached = await cacheGet<string[]>(key);
    if (cached) setDays(cached);
    const net = await NetInfo.fetch();
    if (net.isConnected === false) return;
    try {
      const { data, error } = await supabase.rpc('team_open_days', { p_team: teamId });
      if (error) return; // função ainda não existe ou sem permissão: sem aviso
      const list = ((data as { work_date: string }[]) ?? []).map((r) => r.work_date);
      setDays(list);
      cacheSet(key, list);
    } catch {}
  }, [teamId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);
  useEffect(() => onQueueChange(() => { load(); }), [load]);

  return days;
}
