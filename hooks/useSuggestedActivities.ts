import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const cache = new Map<string, string[]>();

/**
 * Até 5 atividades prováveis para este funcionário neste projeto (ver migration 032).
 * Sem projeto/funcionário ou sem internet: lista vazia (a lista alfabética segue completa).
 */
export function useSuggestedActivities(employeeId: string, projectId: string, date: string): string[] {
  const key = `${employeeId}|${projectId}|${date}`;
  const [ids, setIds] = useState<string[]>(() => cache.get(key) ?? []);

  useEffect(() => {
    if (!employeeId || !projectId) {
      setIds([]);
      return;
    }
    const hit = cache.get(key);
    if (hit) {
      setIds(hit);
      return;
    }
    setIds([]);
    let cancelled = false;
    supabase
      .rpc('suggest_activities', { p_employee: employeeId, p_project: projectId, p_date: date })
      .then(({ data, error }) => {
        if (cancelled || error) return;
        const list = (data as string[] | null) ?? [];
        cache.set(key, list);
        setIds(list);
      })
      .then(undefined, () => {});
    return () => {
      cancelled = true;
    };
  }, [key]);

  return ids;
}
