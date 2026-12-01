import { useState, useEffect, useCallback } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabase';
import { cacheGet, cacheSet } from '../lib/cache';
import { onQueueChange, isNetworkError } from '../lib/sync';
import { PricingGroup } from '../lib/pricing';

/** Grupos (atividade + projeto) do dia com tudo que ajuda a precificar. Só gerente/diretor. */
export function usePricingDay(date: string) {
  const [groups, setGroups] = useState<PricingGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    const key = `pricing:${date}`;
    setError('');
    const cached = await cacheGet<PricingGroup[]>(key);
    if (cached) {
      setGroups(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    const net = await NetInfo.fetch();
    if (net.isConnected === false) {
      setOffline(true);
      setLoading(false);
      return;
    }
    try {
      const { data, error: err } = await supabase.rpc('pricing_day', { p_date: date });
      if (err) throw err;
      const list = ((data as any)?.groups ?? []) as PricingGroup[];
      setGroups(list);
      setOffline(false);
      cacheSet(key, list);
    } catch (e: any) {
      if (isNetworkError(e)) setOffline(true);
      else setError(e?.message ?? 'Não foi possível carregar os preços.');
    }
    setLoading(false);
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => onQueueChange(() => { load(); }), [load]);

  return { groups, loading, error, offline, reload: load };
}

/** Dias anteriores (últimos 14) em que algum grupo ainda não tem o preço do dia. */
export function usePricingPending(refreshKey: string) {
  const [days, setDays] = useState<string[]>([]);

  const load = useCallback(async () => {
    const cached = await cacheGet<string[]>('pricing_pending');
    if (cached) setDays(cached);
    const net = await NetInfo.fetch();
    if (net.isConnected === false) return;
    try {
      const { data, error } = await supabase.rpc('pricing_pending_days');
      if (error) return;
      const list = ((data as { work_date: string }[]) ?? []).map((r) => r.work_date);
      setDays(list);
      cacheSet('pricing_pending', list);
    } catch {}
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  return days;
}
