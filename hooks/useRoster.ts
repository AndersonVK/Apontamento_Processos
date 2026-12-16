import { useState, useEffect, useCallback, useRef } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { cacheGet, cacheSet } from '../lib/cache';
import { getPendingSync } from '../lib/offline';
import { getOutbox, overlayRows } from '../lib/outbox';
import { onQueueChange, isNetworkError, getRejectedApontamentos } from '../lib/sync';
import { shortTime, localDateIso } from '../lib/date';
import {
  Analysis,
  DayStatus,
  Schedule,
  analyze,
  dayStatus,
  DEFAULT_SCHEDULE,
  Interval,
  toMin,
  mergeIntervals,
  subtractIntervals,
} from '../lib/coverage';
import { Absence, Employee, IdleBlock, Loan, Team, TeamDay } from '../types';

export interface RosterRecord {
  id: string;
  start: string;
  end: string;
  activityId: string;
  activityName: string;
  projectId: string;
  projectName: string;
  leaderId: string;
  leaderName: string;
  mine: boolean;
  synced: boolean;
  summary: string;
  /** sem horário final (em andamento): `end` fica vazio */
  open: boolean;
  /** atividade com quantidade e nada informado ainda */
  missingQty: boolean;
  /** fim usado para desenhar/cobrir na linha do tempo (para quem está em andamento: agora, ou o fim da jornada em dias passados) */
  endShown: string;
}

export interface RosterRow {
  employee: { id: string; name: string; teamId: string | null; teamName: string | null };
  borrowed: boolean; // não é da equipe exibida (veio emprestado para este líder)
  schedule: Schedule;
  records: RosterRecord[];
  idle: IdleBlock[];
  absence: Absence | null;
  analysis: Analysis;
  status: DayStatus;
  lastActivityId: string | null;
  lastProjectId: string | null;
  /** horas emprestadas PARA OUTRA equipe (funcionário da equipe exibida) */
  loansOut: LoanView[];
  /** horas emprestadas PARA ESTA equipe (funcionário de outra equipe): só esse horário é cobrado */
  loansIn: LoanView[];
  /** emprestado para outra equipe durante TODA a jornada, sem nada lançado aqui: sai da lista e da contagem */
  lentOutAll: boolean;
}

export interface LoanView {
  id: string;
  start: string;
  end: string;
  fromTeamId: string | null;
  toTeamId: string;
  fromName: string;
  toName: string;
}

export interface RosterSummary {
  total: number;
  complete: number;
  partial: number;
  none: number;
  absent: number;
  noWork: number;
  overlaps: number;
  /** funcionários (da equipe ou emprestados com horário) ainda sem a jornada resolvida */
  unresolved: number;
  /** apontamentos em andamento ou sem quantidade (impedem fechar o dia) */
  incomplete: number;
}

/** Funcionário NAQUELE dia: equipe e jornada vindas do histórico (resolvidas pelo banco). */
interface DayEmployee {
  id: string;
  name: string;
  registration: string | null;
  active: boolean;
  is_member: boolean; // estava na equipe exibida neste dia
  team_id: string | null; // equipe dele naquele dia
  team_name: string | null;
  schedule: {
    shift_start: string;
    shift_end: string;
    break_start: string | null;
    break_end: string | null;
  } | null;
}

interface Bundle {
  team: Team | null;
  employees: DayEmployee[];
  apontamentos: any[];
  absences: Absence[];
  idle: IdleBlock[];
  teamDay: TeamDay | null;
  loans: Loan[];
  teams: { id: string; name: string }[];
}

function scheduleOf(emp: DayEmployee | undefined): Schedule {
  const s = emp?.schedule;
  if (!s?.shift_start || !s?.shift_end) return DEFAULT_SCHEDULE;
  return {
    start: shortTime(s.shift_start),
    end: shortTime(s.shift_end),
    breakStart: s.break_start ? shortTime(s.break_start) : null,
    breakEnd: s.break_end ? shortTime(s.break_end) : null,
  };
}

const EMPTY_SUMMARY: RosterSummary = {
  total: 0, complete: 0, partial: 0, none: 0, absent: 0, noWork: 0, overlaps: 0, unresolved: 0, incomplete: 0,
};

function isMissingTable(err: any): boolean {
  const text = `${err?.code ?? ''} ${err?.message ?? ''}`;
  return /42P01|PGRST205|does not exist|schema cache|Could not find the table/i.test(text);
}

/** Uma única ida ao servidor: quem estava na equipe no dia, jornadas, registros, faltas e estado do dia. */
async function fetchBundle(
  teamId: string,
  date: string
): Promise<{ bundle: Bundle; needsMigration: boolean }> {
  const { data, error } = await supabase.rpc('team_roster', { p_team: teamId, p_date: date });
  if (error) {
    if (/PGRST202|42883|Could not find the function|does not exist/i.test(`${error.code} ${error.message}`)) {
      return {
        needsMigration: true,
        bundle: { team: null, employees: [], apontamentos: [], absences: [], idle: [], teamDay: null, loans: [], teams: [] },
      };
    }
    throw error;
  }
  const r = (data ?? {}) as any;
  return {
    needsMigration: false,
    bundle: {
      team: r.team ?? null,
      employees: r.employees ?? [],
      apontamentos: r.apontamentos ?? [],
      absences: r.absences ?? [],
      idle: r.idle ?? [],
      teamDay: r.team_day ?? null,
      loans: r.loans ?? [],
      teams: r.teams ?? [],
    },
  };
}

/** Fim "de mentirinha" de um apontamento em andamento, só para a linha do tempo e a cobertura. */
export function openEndFor(date: string, start: string, schedule: Schedule): string {
  const s = toMin(start) ?? 0;
  let e: number;
  if (date === localDateIso()) {
    const now = new Date();
    e = now.getHours() * 60 + now.getMinutes();
  } else {
    e = toMin(schedule.end) ?? 1439;
    if (e <= s) e = 1439;
  }
  e = Math.min(Math.max(e, s), 1439);
  return `${String(Math.floor(e / 60)).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`;
}

function fieldSummary(ap: any): string {
  return (ap.field_values ?? [])
    .filter((fv: any) => fv?.field)
    .map((fv: any) => `${fv.field.name}: ${fv.value}${fv.field.unit ? ` ${fv.field.unit}` : ''}`)
    .join(' · ');
}

export function useRoster(teamId: string | null, date: string) {
  const { profile } = useAuth();
  const [rows, setRows] = useState<RosterRow[]>([]);
  const [summary, setSummary] = useState<RosterSummary>(EMPTY_SUMMARY);
  const [team, setTeam] = useState<Team | null>(null);
  const [teamDay, setTeamDay] = useState<TeamDay | null>(null);
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [rejected, setRejected] = useState<string[]>([]);
  const [rejectedRecords, setRejectedRecords] = useState<{ id: string; label: string; error: string }[]>([]);
  // última base de dados conhecida deste dia (para atualizar a tela na hora, sem esperar a rede)
  const baseRef = useRef<{ key: string; bundle: Bundle } | null>(null);

  const compute = useCallback(
    async (bundle: Bundle) => {
      if (!profile) return;
      const ops = await getOutbox();
      const pendingAll = (await getPendingSync()).filter(
        (p) => p.work_date === date && p.leader_id === profile.id
      );
      const cachedAll = (await cacheGet<Employee[]>('employees:all')) ?? [];

      const absences = overlayRows(bundle.absences, 'absences', ops).filter((a) => a.work_date === date);
      const idleAll = overlayRows(bundle.idle, 'idle_blocks', ops).filter((b) => b.work_date === date);
      const loansAll = overlayRows((bundle.loans ?? []) as Loan[], 'employee_loans', ops).filter(
        (l) => l.work_date === date
      );
      const teamName = (id: string | null) =>
        id ? (id === bundle.team?.id ? bundle.team?.name : bundle.teams?.find((t) => t.id === id)?.name) ?? 'outra equipe' : 'sem equipe';
      const toView = (l: Loan): LoanView => ({
        id: l.id,
        start: shortTime(l.start_time),
        end: shortTime(l.end_time),
        fromTeamId: l.from_team_id ?? null,
        toTeamId: l.to_team_id,
        fromName: teamName(l.from_team_id ?? null),
        toName: teamName(l.to_team_id),
      });
      const dayRows = overlayRows(bundle.teamDay ? [bundle.teamDay] : [], 'team_days', ops).filter(
        (d) => d.team_id === teamId && d.work_date === date
      );
      const day = (dayRows[0] as TeamDay | undefined) ?? null;

      // lançamentos ainda não enviados só entram na chamada desta equipe se o funcionário é dela, está
      // emprestado para ela ou o líder é desta equipe (senão apareceriam em toda equipe que o usuário abrir)
      const memberIds0 = new Set(bundle.employees.filter((e) => e.is_member).map((e) => e.id));
      const loanedIn0 = new Set(loansAll.filter((l) => l.to_team_id === teamId).map((l) => l.employee_id));
      const pending = pendingAll.filter(
        (p) =>
          memberIds0.has(p.employee_id) ||
          loanedIn0.has(p.employee_id) ||
          (profile.role === 'leader' && profile.team_id === teamId) ||
          cachedAll.find((e) => e.id === p.employee_id)?.team_id === teamId
      );

      // funcionários do dia (membros + emprestados) e, offline, os que só existem na fila local
      const empMap = new Map<string, DayEmployee>();
      bundle.employees.forEach((e) => empMap.set(e.id, e));
      pending.forEach((p) => {
        if (!empMap.has(p.employee_id)) {
          const known = cachedAll.find((e) => e.id === p.employee_id);
          empMap.set(p.employee_id, {
            id: p.employee_id,
            name: known?.name ?? p.meta?.employee_name ?? 'Funcionário',
            registration: known?.registration ?? null,
            active: true,
            is_member: false,
            team_id: known?.team_id ?? null,
            team_name: known?.team?.name ?? null,
            schedule: null,
          });
        }
      });

      const serverLocalIds = new Set(bundle.apontamentos.map((a) => a.local_id).filter(Boolean));
      const recordsByEmp = new Map<string, RosterRecord[]>();
      const push = (empId: string, rec: RosterRecord) => {
        const list = recordsByEmp.get(empId) ?? [];
        list.push(rec);
        recordsByEmp.set(empId, list);
      };
      bundle.apontamentos.forEach((a) =>
        push(a.employee_id, {
          id: a.id,
          start: shortTime(a.start_time),
          end: shortTime(a.end_time),
          open: !a.end_time,
          missingQty: !!a.missing_qty,
          endShown: shortTime(a.end_time),
          activityId: a.activity_id,
          activityName: a.activity?.name ?? 'Atividade',
          projectId: a.project_id,
          projectName: a.project?.name ?? 'Projeto',
          leaderId: a.leader_id,
          leaderName: a.leader?.name ?? 'outro líder',
          mine: a.leader_id === profile.id,
          synced: true,
          summary: fieldSummary(a),
        })
      );
      pending
        .filter((p) => !serverLocalIds.has(p.id))
        .forEach((p) =>
          push(p.employee_id, {
            id: p.id,
            start: shortTime(p.start_time),
            end: shortTime(p.end_time),
            open: !p.end_time,
            missingQty: !!p.meta?.pending_qty,
            endShown: shortTime(p.end_time),
            activityId: p.activity_id,
            activityName: p.meta?.activity_name ?? 'Atividade',
            projectId: p.project_id,
            projectName: p.meta?.project_name ?? 'Projeto',
            leaderId: p.leader_id,
            leaderName: profile.name,
            mine: true,
            synced: false,
            summary: (p.meta?.fields ?? [])
              .map((f) => `${f.name}: ${f.value}${f.unit ? ` ${f.unit}` : ''}`)
              .join(' · '),
          })
        );

      const teamMemberIds = new Set(bundle.employees.filter((e) => e.is_member).map((e) => e.id));
      const loanInIds = Array.from(
        new Set(loansAll.filter((l) => l.to_team_id === teamId && !teamMemberIds.has(l.employee_id)).map((l) => l.employee_id))
      );
      const order = [
        ...bundle.employees.filter((e) => e.is_member).map((e) => e.id),
        ...loanInIds,
        ...Array.from(recordsByEmp.keys()).filter((id) => !teamMemberIds.has(id) && !loanInIds.includes(id)),
      ];

      const built: RosterRow[] = order.map((empId) => {
        // tolerante: um registro pode citar alguém que não veio na lista do dia
        const emp: DayEmployee = empMap.get(empId) ?? {
          id: empId,
          name: 'Funcionário',
          registration: null,
          active: true,
          is_member: false,
          team_id: null,
          team_name: null,
          schedule: null,
        };
        const isMember = teamMemberIds.has(empId);
        const records = (recordsByEmp.get(empId) ?? []).sort((a, b) => a.start.localeCompare(b.start));
        const idle = idleAll
          .filter((b) => b.employee_id === empId)
          .map((b) => ({ ...b, start_time: shortTime(b.start_time), end_time: shortTime(b.end_time) }))
          .sort((a, b) => a.start_time.localeCompare(b.start_time));
        const absence = absences.find((a) => a.employee_id === empId) ?? null;
        const schedule = scheduleOf(emp);
        records.forEach((r) => { if (r.open) r.endShown = openEndFor(date, r.start, schedule); });
        const blocks = [
          ...records.map((r) => ({ start: r.start, end: r.endShown, kind: 'work' as const })),
          ...idle.map((b) => ({ start: b.start_time, end: b.end_time, kind: 'idle' as const })),
        ];
        const loansOut = isMember
          ? loansAll.filter((l) => l.employee_id === empId && l.to_team_id !== teamId).map(toView)
          : [];
        const loansIn = !isMember
          ? loansAll.filter((l) => l.employee_id === empId && l.to_team_id === teamId).map(toView)
          : [];
        const toInterval = (l: LoanView): Interval => ({ start: toMin(l.start) ?? 0, end: toMin(l.end) ?? 0 });
        // emprestado para esta equipe: cobra só o horário emprestado (sem almoço)
        const analysis = analyze(schedule, blocks, loansIn.length ? loansIn.map(toInterval) : undefined);
        // emprestado para outra equipe: esse horário fica por conta da outra equipe (não é lacuna)
        if (loansOut.length) {
          analysis.gaps = subtractIntervals(analysis.gaps, mergeIntervals(loansOut.map(toInterval)));
        }
        const status = dayStatus({
          noWork: isMember && !!day?.no_work,
          absent: isMember && !!absence,
          blockCount: blocks.length + loansOut.length,
          analysis,
        });
        const mine = records.filter((r) => r.mine);
        return {
          employee: {
            id: emp.id,
            name: emp.name,
            teamId: emp.team_id ?? null,
            teamName: emp.team_name ?? null,
          },
          borrowed: !isMember,
          schedule,
          records,
          idle,
          absence,
          analysis,
          status,
          lastActivityId: mine.length ? mine[mine.length - 1].activityId : null,
          lastProjectId: mine.length ? mine[mine.length - 1].projectId : null,
          loansOut,
          loansIn,
          lentOutAll:
            isMember &&
            loansOut.length > 0 &&
            records.length === 0 &&
            idle.length === 0 &&
            !absence &&
            subtractIntervals(analysis.expected, mergeIntervals(loansOut.map(toInterval))).length === 0,
        };
      });

      // contam na chamada: os da equipe e os emprestados para ela (com horário de empréstimo)
      const members = built.filter((r) => !r.lentOutAll && (!r.borrowed || r.loansIn.length > 0));
      setSummary({
        total: members.length,
        complete: members.filter((r) => r.status === 'complete').length,
        partial: members.filter((r) => r.status === 'partial').length,
        none: members.filter((r) => r.status === 'none').length,
        absent: members.filter((r) => r.status === 'absent').length,
        noWork: members.filter((r) => r.status === 'no_work').length,
        overlaps: built.filter((r) => r.analysis.overlaps.length > 0).length,
        incomplete: built.reduce((n, r) => n + r.records.filter((x) => x.open || x.missingQty).length, 0),
        unresolved: built.filter(
          (r) => !r.lentOutAll && (!r.borrowed || r.loansIn.length > 0) && (r.status === 'none' || r.status === 'partial')
        ).length,
      });
      setRows(built);
      setTeam(bundle.team);
      setTeamDay(day);
      setTeams(bundle.teams ?? []);
      setQueuedCount(pending.filter((p) => !serverLocalIds.has(p.id)).length + ops.length);
      setRejected(ops.filter((o) => o.last_error).map((o) => o.last_error as string));
      // registros recusados pelo servidor, de QUALQUER dia (não podem ficar invisíveis)
      setRejectedRecords(
        (await getRejectedApontamentos())
          .filter((p) => p.leader_id === profile.id)
          .map((p) => ({
            id: p.id,
            label: `${p.meta?.employee_name ?? 'Funcionário'} ${shortTime(p.start_time)}–${shortTime(p.end_time) || 'em andamento'} (${p.work_date.split('-').reverse().join('/')})`,
            error: p.last_error ?? 'O servidor recusou este registro.',
          }))
      );
    },
    [profile?.id, profile?.name, teamId, date]
  );

  const load = useCallback(async () => {
    if (!profile || !teamId) {
      setRows([]);
      setSummary(EMPTY_SUMMARY);
      setLoading(false);
      return;
    }
    const cacheKey = `roster2:${teamId}:${date}`;
    setError('');

    // 1) mostra já o que está guardado no aparelho (não espera a rede)
    if (baseRef.current?.key !== cacheKey) {
      const cached = await cacheGet<Bundle>(cacheKey);
      if (cached) {
        baseRef.current = { key: cacheKey, bundle: cached };
        await compute(cached);
        setLoading(false);
      } else {
        baseRef.current = null;
        setLoading(true);
      }
    }

    // 2) aparelho sabe que está sem rede: não adianta tentar (o cliente insiste ~7s)
    const net = await NetInfo.fetch();
    if (net.isConnected === false) {
      setOffline(true);
      if (baseRef.current) {
        await compute(baseRef.current.bundle);
      } else {
        // sem internet e sem cópia deste dia: monta só com o que está no aparelho
        const all = await cacheGet<Employee[]>('employees:all');
        const members = (all ?? []).filter((x) => x.team_id === teamId);
        await compute({
          team: members[0]?.team ?? null,
          employees: members.map((m) => ({
            id: m.id,
            name: m.name,
            registration: m.registration ?? null,
            active: m.active,
            is_member: true,
            team_id: m.team_id,
            team_name: m.team?.name ?? null,
            schedule: null,
          })),
          apontamentos: [],
          absences: [],
          idle: [],
          teamDay: null,
          loans: [],
          teams: [],
        });
      }
      setLoading(false);
      return;
    }

    // 3) busca no servidor e atualiza
    try {
      const { bundle, needsMigration: nm } = await fetchBundle(teamId, date);
      setNeedsMigration(nm);
      setOffline(false);
      baseRef.current = { key: cacheKey, bundle };
      cacheSet(cacheKey, bundle);
      await compute(bundle);
    } catch (e: any) {
      setOffline(isNetworkError(e));
      if (!isNetworkError(e)) setError(e?.message ?? 'Erro ao carregar');
      if (baseRef.current) await compute(baseRef.current.bundle);
    }
    setLoading(false);
  }, [profile?.id, teamId, date, compute]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(
    () =>
      onQueueChange(() => {
        if (baseRef.current) compute(baseRef.current.bundle); // reflete a alteração imediatamente
        load();
      }),
    [load, compute]
  );

  return {
    rows, summary, team, teamDay, teams, loading, error, offline, needsMigration,
    queuedCount, rejected, rejectedRecords, reload: load,
  };
}

/** Para gerente/diretor: equipes e se o dia de cada uma já foi fechado. */
export function useTeamsOverview(date: string) {
  const [teams, setTeams] = useState<(Team & { closed: boolean })[]>([]);

  const load = useCallback(async () => {
    try {
      const [t, d] = await Promise.all([
        supabase.from('teams').select('*').order('name'),
        supabase.from('team_days').select('team_id, closed_at').eq('work_date', date),
      ]);
      if (t.error) throw t.error;
      const closedSet = new Set(((d.data as any[]) ?? []).filter((x) => x.closed_at).map((x) => x.team_id));
      const list = ((t.data as Team[]) ?? []).map((x) => ({ ...x, closed: closedSet.has(x.id) }));
      setTeams(list);
      cacheSet('teams_overview', list);
    } catch {
      const cached = await cacheGet<(Team & { closed: boolean })[]>('teams_overview');
      if (cached) setTeams(cached);
    }
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => onQueueChange(() => { load(); }), [load]);

  return teams;
}
