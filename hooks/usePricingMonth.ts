import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';

export interface MonthTask {
  activity_id: string;
  activity_name: string;
  records: number;
  people: number;
  hours: number;
  priced: number;
  hour_records: number;
  total: number;
}
export interface MonthTotal {
  employee_id: string;
  name: string;
  total: number;
  hours: number;
  records: number;
  unpriced: number;
}

/** Tarefas executadas no período (com projeto opcional). */
export function usePricingTasks(from: string, to: string, teamId: string, projectId = '') {
  const [tasks, setTasks] = useState<MonthTask[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('pricing_tasks', { p_from: from, p_to: to, p_team: teamId || null, p_project: projectId || null });
    setTasks(((data as any[]) ?? []).map((t) => ({ ...t, hours: Number(t.hours), total: Number(t.total) })) as MonthTask[]);
    setLoading(false);
  }, [from, to, teamId, projectId]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  return { tasks, loading, reload: load };
}

/** Total real do período por funcionário, com a variação desde a última leitura. */
export function useMonthTotals(from: string, to: string, teamId: string, projectId = '') {
  const [totals, setTotals] = useState<MonthTotal[]>([]);
  const [deltas, setDeltas] = useState<Record<string, number>>({});
  const prevRef = useRef<MonthTotal[]>([]);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('pricing_month_totals', { p_from: from, p_to: to, p_team: teamId || null, p_project: projectId || null });
    const next = ((data as any[]) ?? []).map((t) => ({ ...t, total: Number(t.total), hours: Number(t.hours) })) as MonthTotal[];
    const prevMap = new Map(prevRef.current.map((p) => [p.employee_id, p.total]));
    const d: Record<string, number> = {};
    if (prevRef.current.length) {
      for (const n of next) {
        const diff = n.total - (prevMap.get(n.employee_id) ?? n.total);
        if (Math.abs(diff) > 0.004) d[n.employee_id] = diff;
      }
    }
    prevRef.current = next;
    setDeltas(d);
    setTotals(next);
  }, [from, to, teamId, projectId]);
  useEffect(() => { prevRef.current = []; setTotals([]); setDeltas({}); load(); }, [load]);
  return { totals, deltas, reload: load };
}

/** Equipes para o filtro das telas de preço. */
export function useTeamsList() {
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    supabase.from('teams').select('id, name').order('name').then(({ data }) => setTeams((data as any[]) ?? []));
  }, []);
  return teams;
}
