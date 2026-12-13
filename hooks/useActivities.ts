import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { Activity } from '../types';
import { cacheGet, cacheSet } from '../lib/cache';
import { getPendingActivities, pendingToActivity } from '../lib/pendingActivities';
import { onQueueChange } from '../lib/events';

export function useActivities() {
  const [serverActivities, setActivities] = useState<Activity[]>([]);
  const [pending, setPending] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const cached = await cacheGet<Activity[]>('activities');
    if (cached) {
      setActivities(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const { data, error } = await supabase
        .from('activities')
        .select(`
          *,
          fields:activity_fields(
            *,
            options:activity_field_options(*)
          )
        `)
        .eq('active', true)
        .order('name');
      if (error) throw error;

      // ordena campos e opções pela ordem configurada
      const sorted = ((data as Activity[]) ?? []).map((a) => ({
        ...a,
        fields: (a.fields ?? [])
          .slice()
          .sort((x, y) => x.sort_order - y.sort_order)
          .map((f) => ({
            ...f,
            options: (f.options ?? []).slice().sort((x, y) => x.sort_order - y.sort_order),
          })),
      }));
      setActivities(sorted);
      cacheSet('activities', sorted);
    } catch (e: any) {
      if (!cached) setError(e?.message ?? 'Erro ao carregar atividades');
    }
    setLoading(false);
  }, []);

  const loadPending = useCallback(async () => {
    setPending((await getPendingActivities()).map(pendingToActivity));
  }, []);

  useEffect(() => {
    load();
    loadPending();
  }, [load, loadPending]);

  // atividade criada/enviada: atualiza a lista (as pendentes entram na hora; as enviadas vêm do servidor)
  useEffect(
    () => onQueueChange(() => { loadPending(); load(); }),
    [load, loadPending]
  );

  // atividades criadas no aparelho e ainda não enviadas aparecem junto, em ordem alfabética
  const activities = useMemo(
    () =>
      [...serverActivities, ...pending.filter((p) => !serverActivities.some((a) => a.id === p.id))].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
    [serverActivities, pending]
  );

  return { activities, loading, error, reload: load };
}
