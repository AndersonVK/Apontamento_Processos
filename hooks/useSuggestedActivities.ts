import { useEffect, useMemo, useState } from 'react';
import { getLocalCopy } from '../lib/localCopy';
import { useLocalCopy } from './useLocalCopy';
import { getPendingSync } from '../lib/offline';
import { onQueueChange } from '../lib/events';
import { suggestActivities, teamOn, SugEntry } from '../lib/suggest';

/**
 * Até 5 atividades prováveis para este funcionário neste projeto, SEMPRE calculadas na cópia local
 * (mais os lançamentos ainda não enviados deste aparelho) — funciona sem internet e pode estar
 * um pouco desatualizada. Sem cópia, projeto ou funcionário: lista vazia.
 */
export function useSuggestedActivities(employeeId: string, projectId: string, date: string): string[] {
  const { copy, version } = useLocalCopy();
  const [pending, setPending] = useState<SugEntry[]>([]);

  useEffect(() => {
    let alive = true;
    const load = () =>
      getPendingSync()
        .then((rows) => {
          if (alive) setPending(rows.map((r: any) => ({ ...r, team_id: null })));
        })
        .catch(() => {});
    load();
    const off = onQueueChange(load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  return useMemo(() => {
    const c = getLocalCopy();
    if (!c || !employeeId || !projectId) return [];
    const history = c.employee_team_history ?? [];
    const fallback = (id: string) => c.employees.find((e: any) => e.id === id)?.team_id ?? null;
    const base: SugEntry[] = c.apontamentos;
    // lançamentos ainda não enviados não têm equipe: usa a equipe do funcionário naquele dia
    const extra = pending
      .filter((p) => p.activity_id && p.employee_id)
      .map((p) => ({ ...p, team_id: teamOn(p.employee_id, p.work_date, history, fallback(p.employee_id)) }));
    const active = new Set<string>(c.activities.filter((a: any) => a.active !== false).map((a: any) => a.id));
    const pendingOnly = extra.filter((p) => !base.some((b) => (b as any).id && (p as any).id && (b as any).id === (p as any).id));
    return suggestActivities(
      [...base, ...pendingOnly],
      active,
      employeeId,
      projectId,
      date,
      teamOn(employeeId, date, history, fallback(employeeId))
    );
  }, [copy, version, pending, employeeId, projectId, date]);
}
