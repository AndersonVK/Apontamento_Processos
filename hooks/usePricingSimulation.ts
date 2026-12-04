import { useState, useEffect, useCallback } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabase';
import { SimRecord } from '../lib/simulation';

/** Lançamentos de uma atividade no período (só gerente/diretor). */
export function usePricingSimulation(activityId: string, teamId: string, from: string, to: string, projectId = '') {
  const [records, setRecords] = useState<SimRecord[]>([]);
  const [hasQty, setHasQty] = useState(false);
  const [unit, setUnit] = useState<string | null>(null);
  const [qtyFieldId, setQtyFieldId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (silent?: boolean) => {
    if (!activityId || !from || !to) { setRecords([]); return; }
    if (!silent) setLoading(true);
    setError('');
    const net = await NetInfo.fetch();
    if (net.isConnected === false) {
      setError('Sem internet: o simulador precisa de conexão.');
      setLoading(false);
      return;
    }
    try {
      const { data, error: err } = await supabase.rpc('pricing_simulation', {
        p_activity: activityId, p_team: teamId || null, p_from: from, p_to: to, p_project: projectId || null,
      });
      if (err) throw err;
      const d = data as any;
      setHasQty(!!d?.has_qty);
      setUnit(d?.unit ?? null);
      setQtyFieldId(d?.qty_field_id ?? null);
      setRecords(((d?.records ?? []) as any[]).map((r) => ({
        ...r,
        hours: Number(r.hours),
        qty: r.qty === null || r.qty === undefined ? null : Number(r.qty),
        price: r.price === null || r.price === undefined ? null : Number(r.price),
      })) as SimRecord[]);
    } catch (e: any) {
      setError(e?.message ?? 'Não foi possível carregar os lançamentos.');
    }
    setLoading(false);
  }, [activityId, teamId, from, to, projectId]);

  useEffect(() => { load(); }, [load]);

  return { records, hasQty, unit, qtyFieldId, loading, error, reload: load };
}
