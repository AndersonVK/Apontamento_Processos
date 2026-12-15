/**
 * Atividades prováveis para um lançamento (até 5), calculadas na cópia local.
 * Mesmas regras da função suggest_activities do servidor (migration 032):
 *  1–3: o que ESTE funcionário mais fez NESTE projeto (últimos 30 dias COM lançamento no projeto;
 *       peso cai à metade a cada 3 dias com lançamento); só entram atividades que alguém da equipe
 *       lançou no projeto nos últimos 5 dias com lançamento ("tarefa morta" sai);
 *  4–5: o que a EQUIPE mais fez no projeto (últimos 14 dias com lançamento, sem as mortas), as do próprio dia primeiro;
 *  vagas que sobrarem: o que o funcionário mais faz em OUTROS projetos (últimos 30 dias dele).
 * "Dia" = dia com lançamento. O próprio dia conta; dias depois dele não.
 */
export interface SugEntry {
  employee_id: string;
  project_id: string | null;
  activity_id: string;
  team_id: string | null;
  work_date: string;
}

const w = (rn: number) => Math.pow(0.5, (rn - 1) / 3);

/** Equipe do funcionário numa data, pelo histórico ('[início,fim)' em texto); sem histórico, a atual. */
export function teamOn(
  employeeId: string,
  date: string,
  history: { employee_id: string; team_id: string; during: string }[],
  fallback: string | null
): string | null {
  const rows = history.filter((h) => h.employee_id === employeeId);
  if (rows.length === 0) return fallback;
  for (const h of rows) {
    const m = /^[\[(]\s*"?([^,"]*)"?\s*,\s*"?([^,)\]"]*)"?\s*[\])]$/.exec(h.during);
    if (!m) continue;
    const start = m[1] || '0000-01-01';
    const end = m[2] || '9999-12-31';
    if (date >= start && date < end) return h.team_id;
  }
  return fallback;
}

function rankedDays(entries: SugEntry[], limit: number): Map<string, number> {
  const dates = Array.from(new Set(entries.map((e) => e.work_date))).sort().reverse().slice(0, limit);
  return new Map(dates.map((d, i) => [d, i + 1]));
}

export function suggestActivities(
  entries: SugEntry[],
  activeActivities: Set<string>,
  employeeId: string,
  projectId: string | null,
  date: string,
  teamId: string | null
): string[] {
  if (!projectId) return [];
  const upto = entries.filter((e) => e.work_date <= date);
  const inProj = upto.filter((e) => e.project_id === projectId);
  const pdays = rankedDays(inProj, 30);
  const sameTeam = (e: SugEntry) => !teamId || e.team_id === teamId;

  const alive = new Set<string>();
  for (const e of inProj) {
    if ((pdays.get(e.work_date) ?? 99) <= 5 && sameTeam(e)) alive.add(e.activity_id);
  }

  const emp = new Map<string, { score: number; last: string }>();
  for (const e of inProj) {
    const rn = pdays.get(e.work_date);
    if (!rn || e.employee_id !== employeeId) continue;
    const c = emp.get(e.activity_id) ?? { score: 0, last: '' };
    c.score += w(rn);
    if (e.work_date > c.last) c.last = e.work_date;
    emp.set(e.activity_id, c);
  }

  const team = new Map<string, { today: boolean; score: number }>();
  for (const e of inProj) {
    const rn = pdays.get(e.work_date);
    if (!rn || rn > 14 || !sameTeam(e) || !alive.has(e.activity_id)) continue;
    const c = team.get(e.activity_id) ?? { today: false, score: 0 };
    c.score += w(rn);
    if (e.work_date === date) c.today = true;
    team.set(e.activity_id, c);
  }

  const edays = rankedDays(upto.filter((e) => e.employee_id === employeeId), 30);
  const glob = new Map<string, number>();
  for (const e of upto) {
    const rn = edays.get(e.work_date);
    if (!rn || e.employee_id !== employeeId || e.project_id === projectId) continue;
    glob.set(e.activity_id, (glob.get(e.activity_id) ?? 0) + w(rn));
  }

  type Cand = { id: string; prio: number; k1: number; k2: number };
  const cands: Cand[] = [];
  Array.from(emp.entries())
    .filter(([id]) => alive.has(id))
    .sort((a, b) => b[1].score - a[1].score || (a[1].last < b[1].last ? 1 : -1))
    .slice(0, 3)
    .forEach(([id, c]) => cands.push({ id, prio: 1, k1: -c.score, k2: -Date.parse(c.last) }));
  team.forEach((c, id) => cands.push({ id, prio: 2, k1: c.today ? 0 : 1, k2: -c.score }));
  glob.forEach((s, id) => cands.push({ id, prio: 3, k1: -s, k2: 0 }));

  const cmp = (a: Cand, b: Cand) => a.prio - b.prio || a.k1 - b.k1 || a.k2 - b.k2;
  const best = new Map<string, Cand>();
  for (const c of cands.filter((c) => activeActivities.has(c.id)).sort(cmp)) {
    if (!best.has(c.id)) best.set(c.id, c);
  }
  return Array.from(best.values()).sort(cmp).slice(0, 5).map((c) => c.id);
}
