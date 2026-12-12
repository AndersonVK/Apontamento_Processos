import { useGoBack } from '../../../lib/nav';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Pressable,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '../../../lib/supabase';
import { Employee, Team } from '../../../types';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Button } from '../../../components/ui/Button';
import { CheckRow } from '../../../components/ui/Sheet';
import { Card } from '../../../components/ui/Card';
import { ScheduleFields, ScheduleValue, validateSchedule } from '../../../components/apontamento/ScheduleFields';
import { EffectiveDateField } from '../../../components/apontamento/EffectiveDateField';
import { DateActionSheet } from '../../../components/apontamento/DateActionSheet';
import { useAuth } from '../../../contexts/AuthContext';
import { useChangeMinDate } from '../../../hooks/useChangeMinDate';
import { shortTime, localDateIso, formatDateBr, addDaysIso } from '../../../lib/date';
import { describeRange, parseDateRange } from '../../../lib/range';
import { Colors } from '../../../constants/colors';
import { showMessage, confirmAction } from '../../../lib/dialog';
import { formatCpf, onlyDigits, cpfError } from '../../../lib/cpf';
import { notifyEmployeesChanged } from '../../../lib/events';

interface HistoryRow {
  id: string;
  during: string;
  team: { name: string } | null;
}

const DEFAULT_SCHEDULE: ScheduleValue = { start: '07:00', end: '17:00', breakStart: '12:00', breakEnd: '13:00' };

function explain(e: { code?: string; message?: string }) {
  if (e?.code === '23505') return 'Já existe um funcionário com este CPF.';
  return e?.message ?? 'Não foi possível salvar.';
}

export default function EditFuncionarioScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [name, setName] = useState('');
  const [registration, setRegistration] = useState('');
  const [cpf, setCpf] = useState('');
  const [hadCpf, setHadCpf] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [teamId, setTeamId] = useState('');
  const [origTeamId, setOrigTeamId] = useState('');
  const [custom, setCustom] = useState(false);
  const [noTracking, setNoTracking] = useState(false);
  const [origCustom, setOrigCustom] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleValue>(DEFAULT_SCHEDULE);
  const [origSchedule, setOrigSchedule] = useState<ScheduleValue>(DEFAULT_SCHEDULE);
  const [scheduleError, setScheduleError] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [effDate, setEffDate] = useState(localDateIso());
  const [startDate, setStartDate] = useState('');
  const [pending, setPending] = useState<null | { kind: 'start' } | { kind: 'team'; team: string } | { kind: 'status'; active: boolean }>(null);
  const [notice, setNotice] = useState('');
  const [editEvent, setEditEvent] = useState<null | { historyId: string; which: 'from' | 'to'; date: string; kind: 'deactivate' | 'reactivate' | 'transfer'; min?: string; max?: string; note?: string }>(null);
  const { profile } = useAuth();
  const canEditStart = profile?.role === 'director' || profile?.role === 'manager';

  const loadHistory = useCallback(async () => {
    const { data } = await supabase
      .from('employee_team_history')
      .select('id, during, team:teams(name)')
      .eq('employee_id', id);
    const rows = ((data as any[]) ?? []).slice().sort((a, b) => String(a.during).localeCompare(String(b.during)));
    setHistory(rows as HistoryRow[]);
    setHistoryLoaded(true);
  }, [id]);

  const formLoaded = useRef(false);
  const loadEmployee = useCallback(async () => {
    const [{ data: emp }, { data: tms }] = await Promise.all([
      supabase.from('employees').select('*').eq('id', id).single(),
      supabase.from('teams').select('*').order('name'),
    ]);
    if (emp) {
      const sched: ScheduleValue = {
        start: shortTime(emp.shift_start ?? '07:00'),
        end: shortTime(emp.shift_end ?? '17:00'),
        breakStart: shortTime(emp.break_start ?? ''),
        breakEnd: shortTime(emp.break_end ?? ''),
      };
      setEmployee(emp);
      // campos de texto do formulário: só na primeira carga (não apaga o que a pessoa já digitou)
      if (!formLoaded.current) {
        formLoaded.current = true;
        setName(emp.name);
        setRegistration(emp.registration ?? '');
        setCpf(formatCpf(emp.cpf ?? ''));
        setHadCpf(!!emp.cpf);
        setNoTracking(!!emp.no_tracking);
      }
      setTeamId(emp.team_id ?? '');
      setOrigTeamId(emp.team_id ?? '');
      setStartDate(emp.start_date ?? '');
      setCustom(!!emp.custom_schedule);
      setOrigCustom(!!emp.custom_schedule);
      setSchedule(sched);
      setOrigSchedule(sched);
    }
    setTeams(tms ?? []);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadEmployee();
    loadHistory();
  }, [id, loadEmployee, loadHistory]);

  const today = localDateIso();
  const [pendingTeam, setPendingTeam] = useState('');
  // primeiro dia em que uma mudança pode valer: depois do último dia fechado das equipes envolvidas
  const closedMin = useChangeMinDate([origTeamId, pendingTeam || null]);
  const closedToday = !!closedMin && closedMin > today; // hoje também está fechado: precisa reabrir o dia

  // equipe atual: desde quando (início do período aberto no histórico; sem início = desde a data de início)
  const openRow = history.find((h) => parseDateRange(String(h.during)).to === null);
  const currentSince = openRow ? parseDateRange(String(openRow.during)).from ?? startDate : null;

  // desativação: último dia em que ele esteve em alguma equipe (fim do último período), para a reativação
  const lastEnd = history.reduce((acc, h) => {
    const to = parseDateRange(String(h.during)).to;
    return to && to > acc ? to : acc;
  }, '');

  /** Menor data permitida e o motivo: o maior entre "depois dos dias fechados" e a data de início. */
  function limits(extra?: string): { min?: string; note?: string } {
    const cands: { d: string; note: string }[] = [];
    if (closedMin) cands.push({ d: closedMin, note: `dias até ${formatDateBr(addDaysIso(closedMin, -1))} já estão fechados` });
    if (startDate) cands.push({ d: startDate, note: 'data de início do funcionário' });
    if (extra) cands.push({ d: extra, note: `dia em que foi desativado, ${formatDateBr(extra)}` });
    if (!cands.length) return {};
    const top = cands.sort((x, y) => (x.d < y.d ? 1 : -1))[0];
    return { min: top.d, note: top.note };
  }

  const scheduleChanged =
    custom !== origCustom ||
    (custom && JSON.stringify(schedule) !== JSON.stringify(origSchedule));
  // primeira atribuição de equipe: vale desde a data de início (o banco decide), sem perguntar data
  const isFirstAssignment = historyLoaded && history.length === 0 && !origTeamId;

  async function rpc(fn: string, args: Record<string, any>) {
    const { error } = await supabase.rpc(fn, args);
    if (error) throw error;
  }

  /** Depois de gravar uma mudança de data: recarrega e avisa (não depende do botão Salvar). */
  async function afterChange(text: string) {
    notifyEmployeesChanged();
    await Promise.all([loadEmployee(), loadHistory()]);
    setNotice(text);
    setTimeout(() => setNotice((n) => (n === text ? '' : n)), 5000);
  }

  // ---- Equipe: mostrar "RD (desde 01/11/2026)"; escolher outra pede a data e já grava ----
  async function onTeamSelect(next: string) {
    if (!employee || next === origTeamId) return;
    if (isFirstAssignment) {
      try {
        await rpc('set_employee_membership', { p_employee: id, p_team: next || null, p_active: employee.active, p_effective: null });
        await afterChange('Equipe definida (vale desde a data de início).');
      } catch (e: any) {
        showMessage('Erro', explain(e));
      }
      return;
    }
    setPendingTeam(next);
    setPending({ kind: 'team', team: next });
  }
  const teamName = (tid: string) => teams.find((t) => t.id === tid)?.name ?? 'Sem equipe';

  async function confirmStart(iso: string) {
    await rpc('set_employee_start', { p_employee: id, p_date: iso });
    await afterChange(`Data de início alterada para ${formatDateBr(iso)}.`);
  }
  async function confirmTeam(iso: string) {
    if (!employee || pending?.kind !== 'team') return;
    await rpc('set_employee_membership', { p_employee: id, p_team: pending.team || null, p_active: employee.active, p_effective: iso });
    await afterChange(`Equipe alterada para ${teamName(pending.team)} a partir de ${formatDateBr(iso)}.`);
  }
  async function confirmStatus(iso: string) {
    if (!employee || pending?.kind !== 'status') return;
    await rpc('set_employee_membership', { p_employee: id, p_team: employee.team_id ?? null, p_active: pending.active, p_effective: iso });
    await afterChange(pending.active ? `Funcionário reativado a partir de ${formatDateBr(iso)}.` : `Funcionário desativado a partir de ${formatDateBr(iso)}.`);
  }
  function askStatus(active: boolean) {
    if (closedToday) {
      showMessage('Dia fechado', 'O dia de hoje já está fechado. Reabra o dia (ou peça a um gerente) para mudar a situação.');
      return;
    }
    setPending({ kind: 'status', active });
  }

  // ---- Linha do tempo: períodos em ordem e os eventos entre eles (cada evento é um limite editável) ----
  type Period = { id: string; from: string | null; to: string | null; team: string };
  const periods: Period[] = history
    .map((h) => ({ id: h.id, ...parseDateRange(String(h.during)), team: h.team?.name ?? 'Equipe' }))
    .sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''));
  type TLItem =
    | { type: 'period'; p: Period }
    | { type: 'event'; kind: 'deactivate' | 'reactivate' | 'transfer'; label: string; date: string; historyId: string; which: 'from' | 'to'; min?: string; max?: string; note?: string };
  const timeline: TLItem[] = [];
  periods.forEach((per, i) => {
    timeline.push({ type: 'period', p: per });
    const next = periods[i + 1];
    if (per.to && next && next.from === per.to) {
      timeline.push({
        type: 'event', kind: 'transfer', label: `Troca de equipe: ${per.team} → ${next.team}`, date: per.to, historyId: next.id, which: 'from',
        min: per.from ? addDaysIso(per.from, 1) : undefined, max: next.to ? addDaysIso(next.to, -1) : today, note: 'depois do início do período anterior',
      });
    } else if (per.to) {
      timeline.push({
        type: 'event', kind: 'deactivate', label: 'Desativado', date: per.to, historyId: per.id, which: 'to',
        min: per.from ? addDaysIso(per.from, 1) : undefined, max: next?.from ?? today, note: 'depois do início do período',
      });
      if (next?.from) {
        timeline.push({
          type: 'event', kind: 'reactivate', label: 'Reativado', date: next.from, historyId: next.id, which: 'from',
          min: per.to, max: next.to ? addDaysIso(next.to, -1) : today, note: 'dia em que foi desativado',
        });
      }
    }
  });

  async function confirmEvent(iso: string) {
    if (!editEvent) return;
    await rpc('edit_history_boundary', { p_history: editEvent.historyId, p_which: editEvent.which, p_date: iso });
    const what = editEvent.kind === 'deactivate' ? 'desativação' : editEvent.kind === 'reactivate' ? 'reativação' : 'troca de equipe';
    await afterChange(`Data da ${what} corrigida para ${formatDateBr(iso)}.`);
  }

  // ---- Salvar do formulário: só nome, matrícula, CPF, participação e jornada ----
  async function handleSave() {
    if (!name.trim() || !employee) return;
    const ce = cpfError(cpf);
    setErrors({ cpf: ce });
    if (ce) return;
    const schedErr = custom ? validateSchedule(schedule) : '';
    setScheduleError(schedErr);
    if (schedErr) return;
    if (scheduleChanged && closedToday) {
      showMessage('Dia fechado', 'O dia de hoje já está fechado. Reabra o dia (ou peça a um gerente) para alterar a jornada.');
      return;
    }

    setSaving(true);
    const done: string[] = [];
    try {
      if (scheduleChanged) {
        await rpc('set_employee_schedule', {
          p_employee: id,
          p_custom: custom,
          p_start: custom ? schedule.start : null,
          p_end: custom ? schedule.end : null,
          p_bs: custom && schedule.breakStart ? schedule.breakStart : null,
          p_be: custom && schedule.breakEnd ? schedule.breakEnd : null,
          p_effective: effDate,
        });
        done.push('jornada');
      }
      const { error } = await supabase
        .from('employees')
        .update({
          name: name.trim(),
          registration: registration.trim() || null,
          no_tracking: noTracking,
          // CPF: só envia se preenchido ou se havia um e foi apagado
          ...(onlyDigits(cpf) || hadCpf ? { cpf: onlyDigits(cpf) || null } : {}),
        })
        .eq('id', id);
      if (error) throw error;
    } catch (e: any) {
      setSaving(false);
      showMessage('Erro', (done.length ? `Já foi salvo: ${done.join(' e ')}.\n\n` : '') + explain(e));
      loadHistory();
      return;
    }
    setSaving(false);
    notifyEmployeesChanged();
    goBack();
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Editar Funcionário</Text>
        {employee && !employee.active && <Text style={styles.inactive}>Funcionário inativo</Text>}
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}

        <Input label="Nome completo" value={name} onChangeText={setName} required />
        <Input
          label="Matrícula"
          value={registration}
          onChangeText={setRegistration}
          placeholder="Opcional"
          keyboardType="numeric"
        />
        <View style={styles.infoRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.infoLabel}>Data de início</Text>
            <Text style={styles.infoValue}>{startDate ? formatDateBr(startDate) : '—'}</Text>
          </View>
          {canEditStart && startDate ? (
            <Pressable style={styles.editBtn} onPress={() => setPending({ kind: 'start' })} accessibilityLabel="Editar data de início">
              <Text style={styles.editBtnText}>Editar</Text>
            </Pressable>
          ) : null}
        </View>
        <Input
          label="CPF (opcional)"
          value={cpf}
          onChangeText={(v) => { setCpf(formatCpf(v)); setErrors((e) => ({ ...e, cpf: '' })); }}
          placeholder="000.000.000-00"
          keyboardType="number-pad"
          maxLength={14}
          error={errors.cpf}
        />
        <Select
          label="Equipe"
          placeholder="Sem equipe"
          options={[
            { label: 'Sem equipe', value: '' },
            ...teams.map((t) => ({
              label: t.id === teamId && currentSince ? `${t.name} (desde ${formatDateBr(currentSince)})` : t.name,
              value: t.id,
            })),
          ]}
          value={teamId}
          onChange={onTeamSelect}
        />
        <Text style={styles.note}>
          {isFirstAssignment
            ? `Primeira equipe: vale desde a data de início${startDate ? ` (${formatDateBr(startDate)})` : ''}, sem pedir data.`
            : 'Para trocar de equipe, escolha outra: o app pergunta a data da mudança e já salva.'}
        </Text>

        <CheckRow
          label="Não participa do apontamento"
          checked={noTracking}
          onPress={() => setNoTracking((v) => !v)}
        />
        {noTracking && (
          <Text style={styles.note}>Fica só no cadastro: não aparece na chamada do dia nem nos apontamentos.</Text>
        )}

        <CheckRow
          label="Horário diferente do da equipe"
          checked={custom}
          onPress={() => { setCustom((v) => !v); setScheduleError(''); }}
        />
        {custom && (
          <ScheduleFields value={schedule} onChange={(v) => { setSchedule(v); setScheduleError(''); }} error={scheduleError} />
        )}

        {scheduleChanged && (
          <EffectiveDateField
            value={effDate}
            onChange={setEffDate}
            minDate={closedMin && closedMin <= today ? closedMin : undefined}
            label="A nova jornada vale a partir de"
          />
        )}
        {closedToday && (
          <Text style={styles.warn}>
            O dia de hoje já está fechado para a equipe. Para mudar equipe, jornada ou situação, reabra o dia primeiro.
          </Text>
        )}

        <Button title="Salvar" onPress={handleSave} loading={saving} fullWidth size="lg" />
        {employee?.active ? (
          <Button title="Desativar funcionário" onPress={() => askStatus(false)} variant="danger" fullWidth />
        ) : (
          <Button title="Reativar funcionário" onPress={() => askStatus(true)} variant="secondary" fullWidth />
        )}

        <Card style={{ gap: 8 }}>
          <Text style={styles.histTitle}>Histórico de equipes</Text>
          {!historyLoaded ? (
            <Text style={styles.histRow}>Carregando…</Text>
          ) : timeline.length === 0 ? (
            <Text style={styles.histRow}>Nunca esteve em uma equipe.</Text>
          ) : (
            timeline.map((it, i) =>
              it.type === 'period' ? (
                <Text key={`p${it.p.id}`} style={styles.histRow}>
                  <Text style={styles.histTeam}>{it.p.team}</Text> · {describeRange(`[${it.p.from ?? ''},${it.p.to ?? ''})`)}
                </Text>
              ) : (
                <View key={`e${i}`} style={styles.eventRow}>
                  <Text style={styles.eventText}>
                    {it.kind === 'deactivate' ? '⏸' : it.kind === 'reactivate' ? '▶' : '⇄'} {it.label} em {formatDateBr(it.date)}
                  </Text>
                  {canEditStart ? (
                    <Pressable
                      style={styles.eventBtn}
                      onPress={() => setEditEvent({ historyId: it.historyId, which: it.which, date: it.date, kind: it.kind, min: it.min, max: it.max, note: it.note })}
                      accessibilityLabel={`Corrigir ${it.label}`}
                    >
                      <Text style={styles.eventBtnText}>Corrigir data</Text>
                    </Pressable>
                  ) : null}
                </View>
              )
            )
          )}
        </Card>
      </ScrollView>

      <DateActionSheet
        visible={pending?.kind === 'start'}
        title="Alterar a data de início"
        description="Primeiro dia em que o funcionário entra na chamada. Não pode ficar depois de lançamentos já feitos nem mexer em dias fechados. Ao confirmar, já fica salvo."
        confirmLabel="Salvar data de início"
        initial={startDate}
        onClose={() => setPending(null)}
        onConfirm={confirmStart}
      />
      <DateActionSheet
        visible={pending?.kind === 'team'}
        title={`Trocar para ${pending?.kind === 'team' ? teamName(pending.team) : ''}`}
        description={`${employee?.name ?? 'O funcionário'} sai de ${teamName(origTeamId)} e passa para ${pending?.kind === 'team' ? teamName(pending.team) : ''} a partir da data abaixo. Os dias anteriores não mudam. Ao confirmar, já fica salvo.`}
        confirmLabel="Confirmar troca de equipe"
        minDate={limits().min}
        minNote={limits().note}
        onClose={() => { setPending(null); setPendingTeam(''); }}
        onConfirm={confirmTeam}
      />
      <DateActionSheet
        visible={pending?.kind === 'status'}
        title={pending?.kind === 'status' && pending.active ? 'Reativar funcionário' : 'Desativar funcionário'}
        description={pending?.kind === 'status' && pending.active
          ? `${employee?.name ?? ''} volta para a chamada da equipe a partir da data abaixo. Ao confirmar, já fica salvo.`
          : `${employee?.name ?? ''} deixa a chamada a partir da data abaixo; os dias anteriores continuam com ele. Pode ser reativado depois, com nova data. Ao confirmar, já fica salvo.`}
        confirmLabel={pending?.kind === 'status' && pending.active ? 'Confirmar reativação' : 'Confirmar desativação'}
        tone={pending?.kind === 'status' && pending.active ? 'success' : 'danger'}
        minDate={limits(pending?.kind === 'status' && pending.active ? lastEnd || undefined : undefined).min}
        minNote={limits(pending?.kind === 'status' && pending.active ? lastEnd || undefined : undefined).note}
        onClose={() => setPending(null)}
        onConfirm={confirmStatus}
      />
      <DateActionSheet
        visible={!!editEvent}
        title={editEvent?.kind === 'deactivate' ? 'Corrigir a data da desativação' : editEvent?.kind === 'reactivate' ? 'Corrigir a data da reativação' : 'Corrigir a data da troca de equipe'}
        description={editEvent?.kind === 'transfer'
          ? 'Move a troca nos dois lados: o fim da equipe anterior e o começo da nova. Os dias entre a data antiga e a nova passam para a outra equipe. Ao confirmar, já fica salvo.'
          : 'Corrige só esta data no histórico. Dias já fechados não podem ser alterados, e não pode sobrar dia sem equipe com lançamentos. Ao confirmar, já fica salvo.'}
        confirmLabel="Salvar data corrigida"
        initial={editEvent?.date}
        minDate={editEvent?.min}
        minNote={editEvent?.note}
        maxDate={editEvent?.max}
        onClose={() => setEditEvent(null)}
        onConfirm={confirmEvent}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text, marginBottom: 4 },
  inactive: { fontSize: 13, fontWeight: '700', color: Colors.gray500 },
  note: { fontSize: 12, color: Colors.textSecondary, marginTop: -8 },
  warn: { fontSize: 13, color: Colors.danger, lineHeight: 18 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: Colors.gray50, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: Colors.border },
  infoLabel: { fontSize: 12, fontWeight: '600', color: Colors.gray600 },
  infoValue: { fontSize: 16, fontWeight: '700', color: Colors.text, marginTop: 2 },
  editBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary },
  editBtnText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
  notice: { fontSize: 13, fontWeight: '600', color: Colors.primaryDark, backgroundColor: Colors.primaryLight, borderRadius: 10, padding: 10 },
  histTitle: { fontSize: 14, fontWeight: '700', color: Colors.text },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: Colors.border },
  eventText: { flex: 1, fontSize: 13, color: Colors.text, fontWeight: '600' },
  eventBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1.5, borderColor: Colors.primary },
  eventBtnText: { fontSize: 12, fontWeight: '700', color: Colors.primary },
  histRow: { fontSize: 13, color: Colors.textSecondary },
  histTeam: { fontWeight: '700', color: Colors.text },
});
