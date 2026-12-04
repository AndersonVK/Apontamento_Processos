import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, Animated, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { useGoBack } from '../../lib/nav';
import { usePricingSimulation } from '../../hooks/usePricingSimulation';
import { useProjects } from '../../hooks/useProjects';
import { usePricingTasks, useMonthTotals, useTeamsList, useEmployeeRecords } from '../../hooks/usePricingMonth';
import { PrecosMenu } from './PrecosMenu';
import { HoursParam } from './HoursParam';
import { Select } from '../ui/Select';
import { CheckRow } from '../ui/Sheet';
import {
  Basis, DEFAULT_PARAMS, formatHM, SimParams, SimRecord, SimWarning, bandPrices, monthHours, monthlyEarning, roundToPriceStep, simulate,
} from '../../lib/simulation';
import { adjustPrice, formatMoney, formatPrice, parsePrice, priceToText } from '../../lib/pricing';
import { sanitizeNumberInput } from '../../lib/numbers';
import { applyPriceRange, saveQuantity, saveRecordPrice } from '../../lib/pricingEdits';
import { addDaysIso, localDateIso, monthName, parseLocalDate } from '../../lib/date';
import { showMessage, confirmAction } from '../../lib/dialog';
import { Colors } from '../../constants/colors';

const monthStart = (iso: string) => iso.slice(0, 8) + '01';
function monthEnd(first: string) {
  const d = parseLocalDate(first);
  return localDateIso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}
function shiftMonth(first: string, delta: number) {
  const d = parseLocalDate(first);
  return localDateIso(new Date(d.getFullYear(), d.getMonth() + delta, 1));
}
/** 8.75 -> "8:45" (horas e minutos normais). */
const fmtHours = (h: number) => {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
const shortName = (n: string) => n.split(' ').slice(0, 2).join(' ');
const dayLabel = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/');

const WARN_COLOR: Record<SimWarning['level'], { bar: string; bg: string }> = {
  alto: { bar: Colors.danger, bg: Colors.dangerLight },
  medio: { bar: Colors.warning, bg: Colors.warningLight },
  info: { bar: Colors.gray400, bg: Colors.gray50 },
};

/** Versão para computador: filtros e tarefas à esquerda, tabela real no centro, simulação à direita. */
export function SimuladorDesktop() {
  const goBack = useGoBack();
  const today = localDateIso();
  const teams = useTeamsList();
  const { projects } = useProjects(true);
  const [month, setMonth] = useState(monthStart(today));
  const from = month;
  const to = monthEnd(month);
  const [teamId, setTeamId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [activityId, setActivityId] = useState('');
  const [basisSel, setBasisSel] = useState<Basis | null>(null);
  const [params, setParams] = useState<SimParams>(DEFAULT_PARAMS);
  const [showParams, setShowParams] = useState(false);
  const [priceText, setPriceText] = useState('');
  const [taskFilter, setTaskFilter] = useState('');
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [panelOpen, setPanelOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const { tasks, loading: loadingTasks, reload: reloadTasks } = usePricingTasks(from, to, teamId, projectId);
  const sim = usePricingSimulation(activityId, teamId, from, to, projectId);
  const { totals, deltas, reload: reloadTotals } = useMonthTotals(from, to, teamId, projectId);
  const emp = useEmployeeRecords(employeeId, from, to);

  const defaultBasis: Basis = sim.hasQty ? 'quantidade' : 'hora';
  const basis: Basis = basisSel ?? defaultBasis;
  const activity = tasks.find((t) => t.activity_id === activityId);
  const unit = sim.unit;
  const unitLabel = basis === 'hora' ? 'hora' : unit ? unit.replace(/s$/, '') : 'unidade';

  // ao trocar de mês/equipe/projeto, a tarefa escolhida continua se ainda existir
  useEffect(() => {
    if (activityId && !loadingTasks && !tasks.some((t) => t.activity_id === activityId)) setActivityId('');
  }, [tasks, loadingTasks, activityId]);
  useEffect(() => { setBasisSel(null); setPriceText(''); }, [activityId]);

  const result = useMemo(() => simulate(sim.records, basis, params, !!projectId), [sim.records, basis, params, projectId]);
  const prices = bandPrices(result.band);
  const price = parsePrice(priceText);
  // ranking: melhores no topo (sem preço ainda, ordena pela produção)
  const earnings = result.people
    .map((p) => ({ p, e: price === null ? null : monthlyEarning(p, price, basis, params) }))
    .sort((a, b) => {
      const k = (x: { p: (typeof result.people)[number]; e: number | null }) => (x.e !== null ? x.e : basis === 'quantidade' ? x.p.rate ?? 0 : x.p.hours);
      return k(b) - k(a) || a.p.name.localeCompare(b.p.name);
    });
  const avgEarn = (() => {
    const xs = earnings.map((x) => x.e).filter((x): x is number => x !== null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  })();
  const earnColor = (e: number | null) =>
    e === null ? Colors.text : e < params.targetMin - 0.5 ? Colors.danger : e > params.targetMax + 0.5 ? '#b45309' : Colors.primaryDark;

  function setParam<K extends keyof SimParams>(k: K, v: SimParams[K]) { setParams((p) => ({ ...p, [k]: v })); }
  function numParam(k: keyof SimParams, text: string) {
    const v = parsePrice(text);
    if (v !== null) setParam(k, v as any);
  }
  function usePrice(v: number | null) { if (v !== null) setPriceText(priceToText(roundToPriceStep(v))); }

  /** Depois de qualquer alteração real: recarrega tabela, lista de tarefas e totais, e mostra os totais. */
  const afterChange = useCallback(async () => {
    if (activityId) setTouched((s) => new Set(s).add(activityId));
    await Promise.all([sim.reload(true), reloadTasks(), reloadTotals(), employeeId ? emp.reload(true) : Promise.resolve()]);
    setPanelOpen(true);
  }, [activityId, employeeId, sim.reload, reloadTasks, reloadTotals, emp.reload]);

  async function applyAll() {
    if (!activityId || price === null) return;
    const n = result.counts.total;
    const ok = await confirmAction(
      'Aplicar o preço',
      `Aplicar ${formatPrice(price)} por ${unitLabel} a todos os dias de ${activity?.activity_name ?? 'esta tarefa'} neste mês${projectId ? ` no projeto ${projects.find((x) => x.id === projectId)?.name ?? ''}` : ''}${teamId ? ` só para a equipe ${teams.find((t) => t.id === teamId)?.name ?? ''} (ficam como preço próprio quando diferem do preço do dia)` : ' (todas as equipes; os que têm preço próprio não mudam)'}? São ${n} lançamentos nesta base.`,
      'Aplicar'
    );
    if (!ok) return;
    setBusy(true);
    try {
      const r = await applyPriceRange(activityId, teamId, basis, from, to, price, projectId);
      await afterChange();
      showMessage('Preço aplicado', `${formatPrice(price)} por ${unitLabel}: ${r.records} lançamentos em ${r.groups} dia(s). ${r.exceptions_kept ? `${r.exceptions_kept} com preço próprio ficaram como estavam.` : ''}`);
    } catch (e: any) {
      showMessage('Não foi possível aplicar', e?.message ?? 'Erro');
    } finally {
      setBusy(false);
    }
  }

  async function saveReference() {
    if (!activityId || price === null) return;
    if (basis !== defaultBasis) { showMessage('Referência', 'A referência vale para a base normal da atividade.'); return; }
    const scope = projectId ? projects.find((x) => x.id === projectId)?.name ?? 'o projeto' : 'todos os projetos';
    if (!(await confirmAction('Usar como referência', `Gravar ${formatPrice(price)} como preço de referência de ${activity?.activity_name} (${scope})?`, 'Gravar'))) return;
    try {
      let q = supabase.from('activity_reference_prices').select('id').eq('activity_id', activityId);
      q = projectId ? q.eq('project_id', projectId) : q.is('project_id', null);
      const { data: existing, error: e1 } = await q.maybeSingle();
      if (e1) throw e1;
      const res = existing
        ? await supabase.from('activity_reference_prices').update({ unit_value: price }).eq('id', (existing as any).id)
        : await supabase.from('activity_reference_prices').insert({ activity_id: activityId, project_id: projectId || null, unit_value: price });
      if (res.error) throw res.error;
      setTouched((s) => new Set(s).add(activityId));
      showMessage('Referência gravada', `${formatPrice(price)} por ${unitLabel}.`);
    } catch (e: any) {
      showMessage('Não foi possível gravar', e?.message ?? 'Erro');
    }
  }

  // ordenação da tabela do centro: 1º clique A-Z (crescente), 2º Z-A (decrescente)
  const [sort, setSort] = useState<{ k: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const onSort = (k: SortKey) => setSort((cur) => (cur && cur.k === k ? { k, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { k, dir: 'asc' }));
  const sortedRows = useMemo(() => {
    const list = (employeeId ? emp.records : sim.records).map((r, i) => ({ r, i, reason: employeeId ? null : result.rowReasons[i] ?? null }));
    if (!sort) return list;
    const val = (r: SimRecord): string | number | null => {
      switch (sort.k) {
        case 'data': return r.work_date;
        case 'nome': return (employeeId ? r.activity_name : r.name) ?? '';
        case 'projeto': return r.project_name ?? '';
        case 'horas': return r.hours;
        case 'qtd': return r.basis === 'quantidade' ? r.qty : null;
        case 'base': return r.basis;
        case 'preco': return r.price;
        case 'total': return r.price === null ? null : r.price * (r.basis === 'quantidade' ? r.qty ?? 0 : r.hours);
      }
    };
    const dir = sort.dir === 'asc' ? 1 : -1;
    return list.slice().sort((x, y) => {
      const a = val(x.r), b = val(y.r);
      if (a === null && b === null) return x.i - y.i;
      if (a === null) return 1; // vazios sempre no fim
      if (b === null) return -1;
      const c = typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' }) : (a as number) - (b as number);
      return c * dir || x.i - y.i;
    });
  }, [employeeId, emp.records, sim.records, result.rowReasons, sort]);

  const filteredTasks = tasks.filter((t) => t.activity_name.toLowerCase().includes(taskFilter.trim().toLowerCase()));
  const monthLabel = (() => { const d = parseLocalDate(month); return `${monthName(d.getMonth())} de ${d.getFullYear()}`; })();
  const monthTotal = totals.reduce((a, t) => a + t.total, 0);

  return (
    <View style={styles.root}>
      <View style={styles.topbar}>
        <Pressable onPress={() => goBack()} hitSlop={10} accessibilityLabel="Voltar">
          <Ionicons name="chevron-back" size={22} color={Colors.gray700} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Simulador de preço</Text>
          <Text style={styles.subtitle}>Esquerda: mês e tarefa · Centro: lançamentos reais · Direita: simulação</Text>
        </View>
        <PrecosMenu current="simulador" />
      </View>

      <View style={styles.cols}>
        {/* ===== ESQUERDA ===== */}
        <ScrollView style={styles.left} contentContainerStyle={styles.colContent}>
          <View style={styles.monthRow}>
            <Pressable style={styles.monthBtn} onPress={() => setMonth(shiftMonth(month, -1))} accessibilityLabel="Mês anterior">
              <Ionicons name="chevron-back" size={18} color={Colors.gray700} />
            </Pressable>
            <Text style={styles.monthLabel}>{monthLabel}</Text>
            <Pressable style={styles.monthBtn} onPress={() => setMonth(shiftMonth(month, 1))} accessibilityLabel="Próximo mês">
              <Ionicons name="chevron-forward" size={18} color={Colors.gray700} />
            </Pressable>
          </View>
          <Select
            label="Equipe"
            placeholder="Todas as equipes"
            options={[{ label: 'Todas as equipes', value: '' }, ...teams.map((t) => ({ label: t.name, value: t.id }))]}
            value={teamId}
            onChange={setTeamId}
          />
          <Select
            label="Projeto"
            placeholder="Todos os projetos"
            options={[{ label: 'Todos os projetos', value: '' }, ...projects.map((x) => ({ label: x.name, value: x.id }))]}
            value={projectId}
            onChange={setProjectId}
          />

          <Pressable style={styles.paramsHead} onPress={() => setShowParams((v) => !v)}>
            <Ionicons name="options-outline" size={16} color={Colors.gray700} />
            <Text style={styles.paramsTitle}>Metas e filtros</Text>
            <Text style={styles.paramsSummary}>R$ {formatMoney(params.targetMin, 0)} a {formatMoney(params.targetMax, 0)} · {params.days} d × {formatHM(params.hoursPerDay)} h</Text>
            <Ionicons name={showParams ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray400} />
          </Pressable>
          {showParams && (
            <View style={styles.paramsBox}>
              <View style={styles.grid}>
                <Param label="Ganho do mais lento (R$/mês)" value={String(params.targetMin)} onChange={(t) => numParam('targetMin', t)} />
                <Param label="Ganho do mais rápido (R$/mês)" value={String(params.targetMax)} onChange={(t) => numParam('targetMax', t)} />
                <Param label="Dias úteis por mês" value={String(params.days)} onChange={(t) => numParam('days', t)} />
                <HoursParam label="Horas por dia (h:mm)" value={params.hoursPerDay} onChange={(v) => setParam('hoursPerDay', v)} />
                <HoursParam label="Ignorar lançamentos com menos de (h:mm)" value={params.minRecordHours} onChange={(v) => setParam('minRecordHours', v)} allowZero />
                <Param label="Mínimo de dias por pessoa" value={String(params.minDays)} onChange={(t) => numParam('minDays', t)} />
              </View>
              <CheckRow label="Ignorar lançamentos com preço próprio" checked={params.ignoreExceptions} onPress={() => setParam('ignoreExceptions', !params.ignoreExceptions)} />
            </View>
          )}

          <Text style={styles.section}>Tarefas executadas em {monthName(parseLocalDate(month).getMonth()).toLowerCase()} ({tasks.length})</Text>
          <TextInput style={styles.search} value={taskFilter} onChangeText={setTaskFilter} placeholder="Buscar tarefa..." placeholderTextColor={Colors.gray400} />
          <View style={styles.taskBox}>
            <ScrollView style={{ maxHeight: 340 }} nestedScrollEnabled>
              {loadingTasks && <ActivityIndicator style={{ margin: 16 }} color={Colors.primary} />}
              {!loadingTasks && filteredTasks.length === 0 && <Text style={styles.emptySmall}>Nenhuma tarefa neste mês.</Text>}
              {filteredTasks.map((t) => {
                const on = t.activity_id === activityId;
                const cover = t.records ? Math.round((t.priced / t.records) * 100) : 0;
                return (
                  <Pressable key={t.activity_id} style={[styles.task, on && styles.taskOn]} onPress={() => { setEmployeeId(''); setActivityId(t.activity_id); }}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.taskTop}>
                        <Text style={[styles.taskName, on && { color: Colors.primaryDark }]} numberOfLines={1}>{t.activity_name}</Text>
                        {touched.has(t.activity_id) && <Ionicons name="checkmark-circle" size={14} color={Colors.primary} />}
                      </View>
                      <Text style={styles.taskSub}>
                        {t.records} lanç. · {t.people} pessoa(s) · {fmtHours(t.hours)} h
                        {t.hour_records ? ` · ${t.hour_records} por hora` : ''}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.taskTotal}>R$ {formatMoney(t.total, 0)}</Text>
                      <Text style={[styles.taskSub, cover < 100 && { color: '#b45309', fontWeight: '700' }]}>{cover}% com preço</Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {activityId ? (
            <>
              <Text style={styles.section}>O que pode distorcer esta conta</Text>
              <View style={{ gap: 6 }}>
                {result.warnings.map((w, i) => (
                  <View key={i} style={[styles.warn, { backgroundColor: WARN_COLOR[w.level].bg, borderLeftColor: WARN_COLOR[w.level].bar }]}>
                    <Text style={styles.warnTitle}>{w.title}</Text>
                    <Text style={styles.warnDetail}>{w.detail}</Text>
                  </View>
                ))}
              </View>
              <Text style={styles.counts}>
                {result.counts.used} lançamentos usados de {result.counts.total} · {result.people.length} pessoa(s) · {result.counts.daysInPeriod} dia(s)
                {result.counts.medianRate !== null ? ` · mediana ${formatMoney(result.counts.medianRate, 0)} ${unit ?? 'un.'}/h` : ''}
              </Text>
            </>
          ) : null}
        </ScrollView>

        {/* ===== CENTRO ===== */}
        <View style={styles.center}>
          <View style={styles.centerHead}>
            <View style={{ flex: 1 }}>
              {employeeId ? (
                <>
                  <Text style={styles.centerTitle}>{emp.name || 'Funcionário'} · todas as tarefas</Text>
                  <Text style={styles.centerSub}>
                    {emp.records.length} lançamento(s) em {monthLabel} · total R$ {formatMoney(emp.records.reduce((a, r) => a + (r.price === null ? 0 : r.price * (r.basis === 'quantidade' ? r.qty ?? 0 : r.hours)), 0), 2)} · {fmtHours(emp.records.reduce((a, r) => a + r.hours, 0))} h. Altere a quantidade ou o preço: salva ao sair da célula.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.centerTitle}>{activity ? activity.activity_name : 'Lançamentos do mês'}</Text>
                  <Text style={styles.centerSub}>
                    {activityId ? `${sim.records.length} lançamento(s) em ${monthLabel}. Altere a quantidade ou o preço: salva ao sair da célula.` : 'Escolha uma tarefa na lista da esquerda ou um funcionário nos totais.'}
                  </Text>
                </>
              )}
            </View>
            {employeeId ? (
              <Pressable style={styles.backTasks} onPress={() => setEmployeeId('')} accessibilityLabel="Voltar para a tarefa">
                <Ionicons name="arrow-back" size={14} color={Colors.primaryDark} />
                <Text style={styles.backTasksText}>Voltar à tarefa</Text>
              </Pressable>
            ) : sim.hasQty && activityId ? (
              <View style={styles.seg}>
                {(['quantidade', 'hora'] as Basis[]).map((b) => (
                  <Pressable key={b} style={[styles.segBtn, basis === b && styles.segOn]} onPress={() => setBasisSel(b)}>
                    <Text style={[styles.segText, basis === b && styles.segTextOn]}>{b === 'quantidade' ? 'Por quantidade' : 'Por hora'}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
          {sim.error ? <Text style={styles.errBar}>{sim.error}</Text> : null}
          <ScrollView horizontal contentContainerStyle={{ minWidth: 620 }} style={{ flex: 1 }}>
            <View style={{ flex: 1, minWidth: 620 }}>
              <View style={[styles.tr, styles.th]}>
                <SortTh label="Data" k="data" w={52} sort={sort} onSort={onSort} />
                <SortTh label={employeeId ? 'Tarefa' : 'Funcionário'} k="nome" flex sort={sort} onSort={onSort} />
                <SortTh label="Projeto" k="projeto" w={70} sort={sort} onSort={onSort} />
                <SortTh label="Horas" k="horas" w={52} right sort={sort} onSort={onSort} />
                <SortTh label={employeeId ? 'Qtd' : unit ?? 'Qtd'} k="qtd" w={74} right sort={sort} onSort={onSort} />
                <SortTh label="Base" k="base" w={40} sort={sort} onSort={onSort} />
                <SortTh label="Preço" k="preco" w={74} right sort={sort} onSort={onSort} />
                <SortTh label="Total" k="total" w={80} right sort={sort} onSort={onSort} />
                <View style={{ width: 22 }} />
              </View>
              <ScrollView style={{ flex: 1 }}>
                {(employeeId ? emp.loading : activityId && sim.loading) && <ActivityIndicator style={{ margin: 20 }} color={Colors.primary} />}
                {sortedRows.map(({ r, reason, i }) =>
                  employeeId ? (
                    <RecordRow key={r.id ?? i} r={r} reason={null} label={r.activity_name} sub={r.unit ?? undefined} qtyFieldId={r.qty_field_id ?? null} onChanged={afterChange} />
                  ) : (
                    <RecordRow key={r.id ?? i} r={r} reason={reason} qtyFieldId={sim.qtyFieldId} onChanged={afterChange} />
                  )
                )}
                {employeeId && !emp.loading && emp.records.length === 0 && <Text style={styles.emptySmall}>Sem lançamentos deste funcionário neste mês.</Text>}
                {!employeeId && activityId && !sim.loading && sim.records.length === 0 && <Text style={styles.emptySmall}>Sem lançamentos desta tarefa neste mês.</Text>}
              </ScrollView>
            </View>
          </ScrollView>
        </View>

        {/* ===== DIREITA ===== */}
        <View style={styles.rightWrap}>
          <ScrollView style={styles.right} contentContainerStyle={styles.colContent}>
            <Pressable style={styles.totalsBtn} onPress={() => setPanelOpen(true)} accessibilityLabel="Ver totais do mês">
              <Ionicons name="people-outline" size={16} color={Colors.primaryDark} />
              <Text style={styles.totalsBtnText}>Total real do mês por funcionário</Text>
              <Text style={styles.totalsBtnValue}>R$ {formatMoney(monthTotal, 0)}</Text>
            </Pressable>

            {!activityId || result.people.length === 0 ? (
              <Text style={styles.empty}>{activityId ? 'Sem dados válidos para simular. O motivo está em "O que pode distorcer esta conta" (coluna da esquerda).' : 'Escolha uma tarefa para simular.'}</Text>
            ) : (
              <>
                <Text style={styles.section}>Faixa de preço (por {unitLabel})</Text>
                <View style={styles.band}>
                  <View style={styles.bandCol}>
                    <Text style={styles.bandLabel}>Mais lento chega a R$ {formatMoney(params.targetMin, 0)}</Text>
                    <Text style={styles.bandPrice}>{formatPrice(prices.min === null ? null : roundToPriceStep(prices.min))}</Text>
                    {result.band.slowest && <Text style={styles.bandWho}>{shortName(result.band.slowest.name)} · {formatMoney(result.band.slowest.rate ?? 0, 0)}/h</Text>}
                  </View>
                  <View style={styles.bandCol}>
                    <Text style={styles.bandLabel}>Mais rápido chega a R$ {formatMoney(params.targetMax, 0)}</Text>
                    <Text style={styles.bandPrice}>{formatPrice(prices.max === null ? null : roundToPriceStep(prices.max))}</Text>
                    {result.band.fastest && <Text style={styles.bandWho}>{shortName(result.band.fastest.name)} · {formatMoney(result.band.fastest.rate ?? 0, 0)}/h</Text>}
                  </View>
                </View>

                <Text style={styles.section}>Preço para testar</Text>
                <View style={styles.inputBox}>
                  <Text style={styles.rs}>R$</Text>
                  <TextInput
                    style={styles.input}
                    value={priceText}
                    onChangeText={(t) => setPriceText(sanitizeNumberInput(t).replace('.', ','))}
                    keyboardType="decimal-pad"
                    inputMode="decimal"
                    placeholder="0,000"
                    placeholderTextColor={Colors.gray400}
                    accessibilityLabel="Preço para testar"
                  />
                </View>
                <View style={styles.quick}>
                  {[-5, 5].map((pct) => (
                    <Pressable key={pct} style={styles.quickBtn} disabled={price === null} onPress={() => price !== null && setPriceText(priceToText(adjustPrice(price, pct)))}>
                      <Text style={styles.quickText}>{pct > 0 ? `+${pct}%` : `${pct}%`}</Text>
                    </Pressable>
                  ))}
                  <Pressable style={styles.quickBtn} onPress={() => usePrice(prices.min)}><Text style={styles.quickText}>Mínimo</Text></Pressable>
                  <Pressable style={styles.quickBtn} onPress={() => usePrice(prices.mid)}><Text style={styles.quickText}>Meio</Text></Pressable>
                  <Pressable style={styles.quickBtn} onPress={() => usePrice(prices.max)}><Text style={styles.quickText}>Máximo</Text></Pressable>
                </View>

                <Text style={styles.section}>Ganho por mês de cada pessoa ({params.days} dias × {formatHM(params.hoursPerDay)} h)</Text>
                <View style={styles.table}>
                  {earnings.map(({ p, e }, idx) => (
                    <View key={p.employee_id} style={styles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.name} numberOfLines={1}>{idx + 1}º  {p.name}{p.flag === 'fast' ? '  ▲' : p.flag === 'slow' ? '  ▼' : ''}</Text>
                        <Text style={styles.rowSub}>
                          {basis === 'quantidade' ? `${formatMoney(p.rate ?? 0, 0)} ${unit ?? 'un.'}/h · ` : ''}{fmtHours(p.hours)} h · {p.days} dia(s)
                        </Text>
                      </View>
                      <Text style={[styles.earn, { color: earnColor(e) }]}>{e === null ? '—' : `R$ ${formatMoney(e, 0)}`}</Text>
                    </View>
                  ))}
                  {avgEarn !== null && (
                    <View style={[styles.row, { borderBottomWidth: 0 }]}>
                      <Text style={[styles.name, { flex: 1 }]}>Média da equipe</Text>
                      <Text style={[styles.earn, { color: Colors.text }]}>R$ {formatMoney(avgEarn, 0)}</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.legend}>Vermelho: abaixo de R$ {formatMoney(params.targetMin, 0)} · Laranja: acima de R$ {formatMoney(params.targetMax, 0)} · ▲▼ 40% fora da mediana.</Text>

                <Pressable style={[styles.apply, (price === null || busy) && styles.btnOff]} disabled={price === null || busy} onPress={applyAll}>
                  <Ionicons name="checkmark-done" size={16} color={Colors.white} />
                  <Text style={styles.applyText}>{busy ? 'Aplicando...' : `Aplicar a todas as linhas do mês (${result.counts.total})`}</Text>
                </Pressable>
                <Pressable style={[styles.ref, (price === null || basis !== defaultBasis) && styles.btnOff]} disabled={price === null || basis !== defaultBasis} onPress={saveReference}>
                  <Ionicons name="pricetag-outline" size={16} color={Colors.primaryDark} />
                  <Text style={styles.refText}>Usar como preço de referência</Text>
                </Pressable>
              </>
            )}
          </ScrollView>

          <TotalsPanel
            open={panelOpen}
            onClose={() => setPanelOpen(false)}
            totals={totals}
            deltas={deltas}
            selectedId={employeeId}
            onSelect={(id) => setEmployeeId((cur) => (cur === id ? '' : id))}
            monthLabel={monthLabel}
            teamName={[teamId ? teams.find((t) => t.id === teamId)?.name : '', projectId ? projects.find((x) => x.id === projectId)?.name : ''].filter(Boolean).join(' · ') || undefined}
          />
        </View>
      </View>
    </View>
  );
}

type SortKey = 'data' | 'nome' | 'projeto' | 'horas' | 'qtd' | 'base' | 'preco' | 'total';

/** Cabeçalho clicável: 1º clique A-Z, 2º Z-A. */
function SortTh({ label, k, w, flex, right, sort, onSort }: {
  label: string; k: SortKey; w?: number; flex?: boolean; right?: boolean;
  sort: { k: SortKey; dir: 'asc' | 'desc' } | null; onSort: (k: SortKey) => void;
}) {
  const on = sort?.k === k;
  return (
    <Pressable
      onPress={() => onSort(k)}
      accessibilityLabel={`Ordenar por ${label}`}
      style={[{ flexDirection: 'row', alignItems: 'center', gap: 2, justifyContent: right ? 'flex-end' : 'flex-start' }, flex ? { flex: 1, minWidth: 118 } : { width: w }]}
    >
      <Text style={[styles.thText, on && { color: Colors.primaryDark }]} numberOfLines={1}>{label}</Text>
      {on ? <Ionicons name={sort?.dir === 'asc' ? 'arrow-up' : 'arrow-down'} size={11} color={Colors.primaryDark} /> : null}
    </Pressable>
  );
}

/** Uma linha da tabela real: salva ao sair da célula. */
function RecordRow({ r, reason, qtyFieldId, onChanged, label, sub }: { r: SimRecord; reason: string | null; qtyFieldId: string | null; onChanged: () => Promise<void> | void; label?: string; sub?: string }) {
  const [qty, setQty] = useState(r.qty === null ? '' : String(r.qty).replace('.', ','));
  const [price, setPrice] = useState(r.price === null ? '' : priceToText(r.price));
  const [status, setStatus] = useState<'idle' | 'saving' | 'ok' | 'err'>('idle');
  const [msg, setMsg] = useState('');
  useEffect(() => { setQty(r.qty === null ? '' : String(r.qty).replace('.', ',')); setPrice(r.price === null ? '' : priceToText(r.price)); }, [r.start_time, r.end_time, r.qty, r.price]);

  async function run(fn: () => Promise<void>, revert: () => void) {
    setStatus('saving'); setMsg('');
    try {
      await fn();
      setStatus('ok');
      await onChanged();
      setTimeout(() => setStatus((s) => (s === 'ok' ? 'idle' : s)), 2500);
    } catch (e: any) {
      revert();
      setStatus('err');
      setMsg(e?.message ?? 'Erro ao salvar');
    }
  }

  function commitQty() {
    if (!r.id || r.basis !== 'quantidade') return;
    const cur = r.qty === null ? '' : String(r.qty);
    const next = qty.trim().replace(',', '.');
    if (next === '' || Number(next) === Number(cur)) { setQty(cur === '' ? '' : cur.replace('.', ',')); return; }
    run(() => saveQuantity(r.qty_fv_id, r.id as string, qtyFieldId, next), () => setQty(cur.replace('.', ',')));
  }
  function commitPrice() {
    if (!r.id) return;
    const v = price.trim() === '' ? null : parsePrice(price);
    if (price.trim() !== '' && v === null) { setPrice(r.price === null ? '' : priceToText(r.price)); setStatus('err'); setMsg('Preço inválido.'); return; }
    if ((v ?? -1) === (r.price ?? -1)) return;
    run(() => saveRecordPrice(r.id as string, v), () => setPrice(r.price === null ? '' : priceToText(r.price)));
  }

  const total = r.price === null ? null : r.price * (r.basis === 'quantidade' ? r.qty ?? 0 : r.hours);
  return (
    <View style={[styles.tr, reason ? { opacity: 0.6 } : null, status === 'err' && { backgroundColor: Colors.dangerLight }]}>
      <Text style={[styles.td, { width: 52 }]}>{dayLabel(r.work_date)}</Text>
      <View style={{ flex: 1, minWidth: 118 }}>
        <Text style={styles.td} numberOfLines={1}>{label ?? r.name}</Text>
        {sub ? <Text style={styles.reason}>{sub}</Text> : null}
        {reason ? <Text style={styles.reason}>fora da conta: {reason}</Text> : null}
        {status === 'err' && msg ? <Text style={styles.rowErr}>{msg}</Text> : null}
      </View>
      <Text style={[styles.td, { width: 70 }]} numberOfLines={1}>{r.project_name ?? '—'}</Text>
      <Text style={[styles.td, { width: 52, textAlign: 'right' }]}>{fmtHours(r.hours)}</Text>
      {r.basis === 'quantidade' ? (
        <TextInput
          style={[styles.cell, { width: 74, textAlign: 'right' }]}
          value={qty}
          onChangeText={(t) => setQty(sanitizeNumberInput(t).replace('.', ','))}
          onBlur={commitQty}
          onSubmitEditing={commitQty}
          keyboardType="decimal-pad"
          selectTextOnFocus
          accessibilityLabel={`Quantidade ${r.name} ${r.work_date}`}
        />
      ) : (
        <Text style={[styles.td, { width: 74, textAlign: 'right', color: Colors.gray400 }]}>—</Text>
      )}
      <Text style={[styles.td, { width: 40, color: r.basis === 'hora' ? '#b45309' : Colors.gray500, fontWeight: '700' }]}>{r.basis === 'hora' ? 'Hora' : 'Qtd'}</Text>
      <TextInput
        style={[styles.cell, { width: 74, textAlign: 'right' }, r.is_exception && { borderColor: Colors.warning, backgroundColor: Colors.warningLight }]}
        value={price}
        onChangeText={(t) => setPrice(sanitizeNumberInput(t).replace('.', ','))}
        onBlur={commitPrice}
        onSubmitEditing={commitPrice}
        keyboardType="decimal-pad"
        placeholder="—"
        placeholderTextColor={Colors.gray400}
        selectTextOnFocus
        accessibilityLabel={`Preço ${r.name} ${r.work_date}`}
      />
      <View style={{ width: 80, alignItems: 'flex-end' }}>
        <Text style={[styles.td, { fontWeight: '700' }]}>{total === null ? '—' : formatMoney(total, 2)}</Text>
        {total !== null && r.hours > 0 ? <Text style={styles.reason}>{formatMoney(total / r.hours, 2)}/h</Text> : null}
      </View>
      <View style={{ width: 22, alignItems: 'center' }}>
        {status === 'saving' ? <ActivityIndicator size="small" color={Colors.primary} /> : status === 'ok' ? <Ionicons name="checkmark" size={16} color={Colors.primary} /> : status === 'err' ? <Ionicons name="alert-circle" size={16} color={Colors.danger} /> : null}
      </View>
    </View>
  );
}

/** Janela que desliza da direita cobrindo quase toda a coluna: total real do mês de cada funcionário. */
function TotalsPanel({ open, onClose, totals, deltas, monthLabel, teamName, selectedId, onSelect }: {
  open: boolean; onClose: () => void; totals: { employee_id: string; name: string; total: number; hours: number; records: number; unpriced: number }[];
  deltas: Record<string, number>; monthLabel: string; teamName?: string; selectedId: string; onSelect: (id: string) => void;
}) {
  const [w, setW] = useState(380);
  const x = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(x, { toValue: open ? 0 : 1, duration: 220, useNativeDriver: false }).start();
  }, [open, x]);
  const sum = totals.reduce((a, t) => a + t.total, 0);
  const unpricedAll = totals.reduce((a, t) => a + t.unpriced, 0);
  return (
    <Animated.View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      pointerEvents={open ? 'auto' : 'none'}
      style={[styles.panel, { transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, w + 40] }) }] }]}
      testID="painel-totais"
    >
      <View style={styles.panelHead}>
        <View style={{ flex: 1 }}>
          <Text style={styles.panelTitle}>Total real do mês por funcionário</Text>
          <Text style={styles.panelSub}>{monthLabel}{teamName ? ` · ${teamName}` : ''} · todas as tarefas · toque no nome para ver os lançamentos</Text>
        </View>
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Fechar totais"><Ionicons name="close" size={22} color={Colors.gray600} /></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: 12, gap: 2 }}>
        {[...totals].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).map((t, idx) => {
          const d = deltas[t.employee_id];
          return (
            <Pressable key={t.employee_id} onPress={() => onSelect(t.employee_id)} accessibilityLabel={`Ver lançamentos de ${t.name}`} style={[styles.prow, d !== undefined && { backgroundColor: d >= 0 ? '#ecfdf5' : Colors.dangerLight }, selectedId === t.employee_id && styles.prowOn]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{idx + 1}º  {t.name}</Text>
                <Text style={styles.rowSub}>
                  {fmtHours(t.hours)} h · {t.records} lanç.
                  {t.unpriced ? <Text style={{ color: '#b45309', fontWeight: '700' }}>{`  · ${t.unpriced} sem preço`}</Text> : null}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.earn}>R$ {formatMoney(t.total, 2)}</Text>
                {d !== undefined && <Text style={{ fontSize: 11, fontWeight: '800', color: d >= 0 ? Colors.primaryDark : Colors.danger }}>{d >= 0 ? '▲ +' : '▼ -'}R$ {formatMoney(Math.abs(d), 2)}</Text>}
              </View>
            </Pressable>
          );
        })}
        {totals.length === 0 && <Text style={styles.emptySmall}>Sem lançamentos neste mês.</Text>}
      </ScrollView>
      <View style={styles.panelFoot}>
        <Text style={styles.panelFootLabel}>Total do mês{unpricedAll ? ` (${unpricedAll} lançamento(s) sem preço)` : ''}</Text>
        <Text style={styles.panelFootValue}>R$ {formatMoney(sum, 2)}</Text>
      </View>
    </Animated.View>
  );
}

function Param({ label, value, onChange }: { label: string; value: string; onChange: (t: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  return (
    <View style={styles.param}>
      <Text style={styles.paramLabel}>{label}</Text>
      <TextInput
        style={styles.paramInput}
        value={text}
        onChangeText={(t) => { const s = sanitizeNumberInput(t).replace('.', ','); setText(s); onChange(s); }}
        keyboardType="decimal-pad"
        inputMode="decimal"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },
  topbar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border },
  title: { fontSize: 18, fontWeight: '700', color: Colors.text },
  subtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  cols: { flex: 1, flexDirection: 'row', minHeight: 0 },
  left: { width: 340, flexGrow: 0, flexShrink: 0, borderRightWidth: 1, borderRightColor: Colors.border, backgroundColor: Colors.white },
  center: { flex: 1, minWidth: 0, backgroundColor: Colors.background },
  rightWrap: { width: 390, flexGrow: 0, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: Colors.border, backgroundColor: Colors.white, overflow: 'hidden' },
  right: { flex: 1 },
  colContent: { padding: 12, gap: 10 },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  monthBtn: { padding: 8, borderRadius: 8, backgroundColor: Colors.gray100 },
  monthLabel: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '800', color: Colors.text },
  paramsHead: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.gray50, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, padding: 10 },
  paramsTitle: { fontSize: 13, fontWeight: '700', color: Colors.text },
  paramsSummary: { flex: 1, fontSize: 11, color: Colors.textSecondary, textAlign: 'right' },
  paramsBox: { backgroundColor: Colors.gray50, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, padding: 10, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  param: { width: '48%', gap: 3 },
  paramLabel: { fontSize: 11, color: Colors.gray600, fontWeight: '600' },
  paramInput: { borderWidth: 1, borderColor: Colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, color: Colors.text, minWidth: 0, width: '100%' as any, backgroundColor: Colors.white },
  section: { fontSize: 12, fontWeight: '700', color: Colors.gray700, textTransform: 'uppercase', marginTop: 4 },
  search: { borderWidth: 1, borderColor: Colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: Colors.text },
  taskBox: { borderWidth: 1, borderColor: Colors.border, borderRadius: 10, overflow: 'hidden' },
  task: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  taskOn: { backgroundColor: Colors.primaryLight },
  taskTop: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  taskName: { fontSize: 13, fontWeight: '700', color: Colors.text, flexShrink: 1 },
  taskSub: { fontSize: 11, color: Colors.gray500, marginTop: 1 },
  taskTotal: { fontSize: 13, fontWeight: '800', color: Colors.text },
  emptySmall: { textAlign: 'center', color: Colors.gray400, padding: 16, fontSize: 12 },
  empty: { textAlign: 'center', color: Colors.gray400, padding: 30, fontSize: 14 },
  warn: { borderLeftWidth: 4, borderRadius: 8, padding: 9, gap: 2 },
  warnTitle: { fontSize: 12, fontWeight: '700', color: Colors.text },
  warnDetail: { fontSize: 11, color: Colors.textSecondary, lineHeight: 16 },
  counts: { fontSize: 11, color: Colors.gray500 },
  centerHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border },
  centerTitle: { fontSize: 16, fontWeight: '800', color: Colors.text },
  centerSub: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  seg: { flexDirection: 'row', backgroundColor: Colors.gray100, borderRadius: 10, padding: 3 },
  segBtn: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 8 },
  segOn: { backgroundColor: Colors.white },
  segText: { fontSize: 12, fontWeight: '600', color: Colors.gray500 },
  segTextOn: { color: Colors.primaryDark },
  errBar: { backgroundColor: Colors.dangerLight, color: Colors.danger, padding: 8, fontSize: 12, fontWeight: '600' },
  tr: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border, backgroundColor: Colors.white },
  th: { backgroundColor: Colors.gray50, paddingVertical: 8 },
  thText: { fontSize: 11, fontWeight: '700', color: Colors.gray600, textTransform: 'uppercase' },
  td: { fontSize: 12, color: Colors.text },
  cell: { borderWidth: 1, borderColor: Colors.border, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 5, fontSize: 12, color: Colors.text, backgroundColor: Colors.white, minWidth: 0 },
  reason: { fontSize: 10, color: Colors.gray500, fontWeight: '600' },
  rowErr: { fontSize: 10, color: Colors.danger, fontWeight: '700' },
  totalsBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.primaryLight, borderRadius: 10, padding: 10 },
  totalsBtnText: { flex: 1, fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  totalsBtnValue: { fontSize: 13, fontWeight: '800', color: Colors.primaryDark },
  band: { flexDirection: 'row', gap: 8 },
  bandCol: { flex: 1, backgroundColor: Colors.gray50, borderRadius: 8, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 8, paddingVertical: 6, gap: 0 },
  bandLabel: { fontSize: 10, color: Colors.gray500, fontWeight: '600' },
  bandPrice: { fontSize: 15, fontWeight: '800', color: Colors.text },
  bandWho: { fontSize: 10, color: Colors.textSecondary },
  inputBox: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'stretch', borderWidth: 1, borderColor: Colors.border, borderRadius: 8, paddingHorizontal: 8, backgroundColor: Colors.white },
  rs: { fontSize: 12, color: Colors.gray500, fontWeight: '600' },
  input: { flex: 1, minWidth: 0, width: '100%' as any, fontSize: 15, fontWeight: '700', color: Colors.text, paddingVertical: 4 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  quickBtn: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, backgroundColor: Colors.gray100 },
  quickText: { fontSize: 11, fontWeight: '700', color: Colors.gray700 },
  table: { backgroundColor: Colors.white, borderRadius: 12, borderWidth: 1, borderColor: Colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  name: { fontSize: 13, fontWeight: '600', color: Colors.text },
  rowSub: { fontSize: 11, color: Colors.gray500, marginTop: 1 },
  earn: { fontSize: 14, fontWeight: '800', color: Colors.text },
  legend: { fontSize: 11, color: Colors.gray400 },
  apply: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 12 },
  applyText: { color: Colors.white, fontWeight: '700', fontSize: 14 },
  ref: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: Colors.primaryLight, borderRadius: 10, paddingVertical: 11 },
  refText: { color: Colors.primaryDark, fontWeight: '700', fontSize: 13 },
  btnOff: { opacity: 0.45 },
  panel: { position: 'absolute', top: 0, bottom: 0, right: 0, width: '94%', backgroundColor: Colors.white, borderLeftWidth: 1, borderLeftColor: Colors.border, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 10 },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: Colors.border },
  panelTitle: { fontSize: 14, fontWeight: '800', color: Colors.text },
  panelSub: { fontSize: 11, color: Colors.textSecondary, marginTop: 1 },
  prowOn: { borderWidth: 2, borderColor: Colors.primary },
  backTasks: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: Colors.primaryLight, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  backTasksText: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  prow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 9, borderRadius: 8 },
  panelFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderTopWidth: 1, borderTopColor: Colors.border, backgroundColor: Colors.gray50 },
  panelFootLabel: { flex: 1, fontSize: 12, fontWeight: '700', color: Colors.gray600 },
  panelFootValue: { fontSize: 16, fontWeight: '800', color: Colors.text },
});
