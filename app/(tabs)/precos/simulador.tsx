import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../../lib/supabase';
import { useGoBack } from '../../../lib/nav';
import { useActivities } from '../../../hooks/useActivities';
import { useTeamsList } from '../../../hooks/usePricingMonth';
import { useProjects } from '../../../hooks/useProjects';
import { usePricingSimulation } from '../../../hooks/usePricingSimulation';
import { PrecosMenu } from '../../../components/precos/PrecosMenu';
import { HoursParam } from '../../../components/precos/HoursParam';
import { SimuladorDesktop } from '../../../components/precos/SimuladorDesktop';
import { Select } from '../../../components/ui/Select';
import { CheckRow } from '../../../components/ui/Sheet';
import { CalendarSheet } from '../../../components/apontamento/CalendarSheet';
import {
  Basis, DEFAULT_PARAMS, formatHM, SimParams, SimWarning, bandPrices, monthHours, monthlyEarning, roundToPriceStep, simulate,
} from '../../../lib/simulation';
import { adjustPrice, formatMoney, formatPrice, parsePrice, priceToText } from '../../../lib/pricing';
import { sanitizeNumberInput } from '../../../lib/numbers';
import { quantityFieldOf } from '../../../lib/payBasis';
import { addDaysIso, formatDateBr, localDateIso, parseLocalDate } from '../../../lib/date';
import { showMessage, confirmAction } from '../../../lib/dialog';
import { Colors } from '../../../constants/colors';
import { HEADER_TOP_PADDING } from '../../../constants/layout';

type Preset = 'mes' | 'anterior' | '14d' | 'custom';

function monthStart(iso: string) { return iso.slice(0, 8) + '01'; }
function periodFor(p: Preset, today: string, custom: { from: string; to: string }): { from: string; to: string } {
  if (p === 'mes') return { from: monthStart(today), to: today };
  if (p === '14d') return { from: addDaysIso(today, -13), to: today };
  if (p === 'anterior') {
    const last = addDaysIso(monthStart(today), -1);
    return { from: monthStart(last), to: last };
  }
  return custom;
}

const WARN_COLOR: Record<SimWarning['level'], { bar: string; bg: string }> = {
  alto: { bar: Colors.danger, bg: Colors.dangerLight },
  medio: { bar: Colors.warning, bg: Colors.warningLight },
  info: { bar: Colors.gray400, bg: Colors.gray50 },
};

/** Computador (tela larga): 3 faixas. Celular/tablet estreito: a versão em coluna única abaixo. */
export default function SimuladorScreen() {
  const { width } = useWindowDimensions();
  return width >= 1100 ? <SimuladorDesktop /> : <SimuladorMobile />;
}

function SimuladorMobile() {
  const goBack = useGoBack();
  const today = localDateIso();
  const { activities } = useActivities();
  const teams = useTeamsList();
  const { projects } = useProjects(true);
  const [activityId, setActivityId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [basis, setBasis] = useState<Basis>('quantidade');
  const [preset, setPreset] = useState<Preset>('mes');
  const [custom, setCustom] = useState({ from: monthStart(today), to: today });
  const [calFor, setCalFor] = useState<'from' | 'to' | null>(null);
  const [showParams, setShowParams] = useState(false);
  const [params, setParams] = useState<SimParams>(DEFAULT_PARAMS);
  const [priceText, setPriceText] = useState('');
  const [saving, setSaving] = useState(false);

  const period = periodFor(preset, today, custom);
  const activity = activities.find((a) => a.id === activityId);
  const activityHasQty = !!quantityFieldOf(activity?.fields);
  const defaultBasis: Basis = activityHasQty ? 'quantidade' : 'hora';
  const { records, unit, loading, error } = usePricingSimulation(activityId, teamId, period.from, period.to, projectId);

  // ao trocar de atividade, volta para a base normal dela
  useEffect(() => { setBasis(defaultBasis); setPriceText(''); }, [activityId, defaultBasis]);

  const result = useMemo(() => simulate(records, basis, params, !!projectId), [records, basis, params, projectId]);
  const prices = bandPrices(result.band);
  const price = parsePrice(priceText);
  const mh = monthHours(params);
  const unitLabel = basis === 'hora' ? 'hora' : unit ? unit.replace(/s$/, '') : 'unidade';

  function setParam<K extends keyof SimParams>(k: K, v: SimParams[K]) { setParams((p) => ({ ...p, [k]: v })); }
  function numParam(k: keyof SimParams, text: string) {
    const v = parsePrice(text);
    if (v !== null) setParam(k, v as any);
  }
  function usePrice(v: number | null) { if (v !== null) setPriceText(priceToText(roundToPriceStep(v))); }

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

  async function saveReference() {
    if (!activityId || price === null) return;
    if (basis !== defaultBasis) { showMessage('Referência', 'A referência vale para a base normal da atividade. Esta simulação é da outra base.'); return; }
    const scope = projectId ? projects.find((x) => x.id === projectId)?.name ?? 'o projeto' : 'todos os projetos';
    if (!(await confirmAction('Usar como referência', `Gravar ${formatPrice(price)} como preço de referência de ${activity?.name} (${scope})?`, 'Gravar'))) return;
    setSaving(true);
    try {
      let q = supabase.from('activity_reference_prices').select('id').eq('activity_id', activityId);
      q = projectId ? q.eq('project_id', projectId) : q.is('project_id', null);
      const { data: existing, error: e1 } = await q.maybeSingle();
      if (e1) throw e1;
      const res = existing
        ? await supabase.from('activity_reference_prices').update({ unit_value: price }).eq('id', (existing as any).id)
        : await supabase.from('activity_reference_prices').insert({ activity_id: activityId, project_id: projectId || null, unit_value: price });
      if (res.error) throw res.error;
      showMessage('Referência gravada', `${formatPrice(price)} por ${unitLabel}.`);
    } catch (e: any) {
      showMessage('Não foi possível gravar', e?.message ?? 'Erro');
    } finally {
      setSaving(false);
    }
  }

  const earnColor = (e: number | null) =>
    e === null ? Colors.text : e < params.targetMin - 0.5 ? Colors.danger : e > params.targetMax + 0.5 ? '#b45309' : Colors.primaryDark;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={() => goBack()} hitSlop={10} accessibilityLabel="Voltar">
          <Ionicons name="chevron-back" size={22} color={Colors.gray700} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Simulador de preço</Text>
          <Text style={styles.subtitle}>Qual preço leva o mais lento e o mais rápido aos ganhos-alvo.</Text>
        </View>
        <PrecosMenu current="simulador" />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Select
          label="Tarefa"
          placeholder="Escolher a tarefa..."
          options={activities.map((a) => ({ label: a.name, value: a.id }))}
          value={activityId}
          onChange={setActivityId}
        />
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

        {activityHasQty && (
          <View style={styles.seg}>
            {(['quantidade', 'hora'] as Basis[]).map((b) => (
              <Pressable key={b} style={[styles.segBtn, basis === b && styles.segOn]} onPress={() => setBasis(b)}>
                <Text style={[styles.segText, basis === b && styles.segTextOn]}>{b === 'quantidade' ? 'Por quantidade' : 'Sem quantidade (por hora)'}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <View style={styles.chips}>
          {([['mes', 'Este mês'], ['14d', 'Últimos 14 dias'], ['anterior', 'Mês anterior'], ['custom', 'Escolher datas']] as [Preset, string][]).map(([k, label]) => (
            <Pressable key={k} style={[styles.chip, preset === k && styles.chipOn]} onPress={() => setPreset(k)}>
              <Text style={[styles.chipText, preset === k && styles.chipTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {preset === 'custom' ? (
          <View style={styles.dates}>
            <Pressable style={styles.dateBtn} onPress={() => setCalFor('from')}>
              <Text style={styles.dateLabel}>De</Text>
              <Text style={styles.dateValue}>{formatDateBr(custom.from)}</Text>
            </Pressable>
            <Pressable style={styles.dateBtn} onPress={() => setCalFor('to')}>
              <Text style={styles.dateLabel}>Até</Text>
              <Text style={styles.dateValue}>{formatDateBr(custom.to)}</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.periodText}>Período: {formatDateBr(period.from)} a {formatDateBr(period.to)}</Text>
        )}

        <Pressable style={styles.paramsHead} onPress={() => setShowParams((v) => !v)}>
          <Ionicons name="options-outline" size={16} color={Colors.gray700} />
          <Text style={styles.paramsTitle}>Metas e filtros</Text>
          <Text style={styles.paramsSummary}>
            R$ {formatMoney(params.targetMin, 0)} a {formatMoney(params.targetMax, 0)} · {params.days} dias × {formatHM(params.hoursPerDay)} h
          </Text>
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
            <CheckRow label="Ignorar lançamentos com preço próprio (exceção)" checked={params.ignoreExceptions} onPress={() => setParam('ignoreExceptions', !params.ignoreExceptions)} />
          </View>
        )}

        {!activityId ? (
          <Text style={styles.empty}>Escolha uma tarefa para simular.</Text>
        ) : error ? (
          <View style={[styles.warn, { backgroundColor: Colors.dangerLight, borderLeftColor: Colors.danger }]}>
            <Text style={styles.warnTitle}>{error}</Text>
          </View>
        ) : loading ? (
          <Text style={styles.empty}>Carregando…</Text>
        ) : (
          <>
            {/* distorções: sempre visíveis, antes do resultado */}
            <Text style={styles.section}>O que pode distorcer esta conta</Text>
            <View style={{ gap: 6 }} testID="distorcoes">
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

            {result.people.length > 0 && (
              <>
                <Text style={styles.section}>Faixa de preço (por {unitLabel})</Text>
                <View style={styles.band}>
                  <View style={styles.bandCol}>
                    <Text style={styles.bandLabel}>Mais lento chega a R$ {formatMoney(params.targetMin, 0)}</Text>
                    <Text style={styles.bandPrice}>{formatPrice(prices.min === null ? null : roundToPriceStep(prices.min))}</Text>
                    {result.band.slowest && <Text style={styles.bandWho}>{result.band.slowest.name.split(' ').slice(0, 2).join(' ')} · {formatMoney(result.band.slowest.rate ?? 0, 0)}/h</Text>}
                  </View>
                  <View style={styles.bandCol}>
                    <Text style={styles.bandLabel}>Mais rápido chega a R$ {formatMoney(params.targetMax, 0)}</Text>
                    <Text style={styles.bandPrice}>{formatPrice(prices.max === null ? null : roundToPriceStep(prices.max))}</Text>
                    {result.band.fastest && <Text style={styles.bandWho}>{result.band.fastest.name.split(' ').slice(0, 2).join(' ')} · {formatMoney(result.band.fastest.rate ?? 0, 0)}/h</Text>}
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
                  {earnings.map(({ p, e }) => (
                    <View key={p.employee_id} style={styles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.name} numberOfLines={1}>
                          {p.name}
                          {p.flag === 'fast' ? '  ▲' : p.flag === 'slow' ? '  ▼' : ''}
                        </Text>
                        <Text style={styles.rowSub}>
                          {basis === 'quantidade' ? `${formatMoney(p.rate ?? 0, 0)} ${unit ?? 'un.'}/h · ` : ''}{formatMoney(p.hours, 1)} h · {p.days} dia(s)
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
                <Text style={styles.legend}>Vermelho: abaixo de R$ {formatMoney(params.targetMin, 0)} · Laranja: acima de R$ {formatMoney(params.targetMax, 0)} · ▲▼ produção 40% acima/abaixo da mediana.</Text>

                <Pressable
                  style={[styles.save, (price === null || saving || basis !== defaultBasis) && styles.saveOff]}
                  disabled={price === null || saving || basis !== defaultBasis}
                  onPress={saveReference}
                >
                  <Ionicons name="pricetag" size={16} color={Colors.white} />
                  <Text style={styles.saveText}>{saving ? 'Gravando...' : 'Usar como preço de referência'}</Text>
                </Pressable>
                {basis !== defaultBasis && <Text style={styles.legend}>A referência vale só para a base normal da atividade.</Text>}
              </>
            )}
          </>
        )}
      </ScrollView>

      <CalendarSheet
        visible={calFor !== null}
        selected={calFor === 'to' ? custom.to : custom.from}
        teamId={null}
        showMarks={false}
        title={calFor === 'to' ? 'Até' : 'De'}
        onSelect={(iso) => {
          setCustom((c) => {
            const next = { ...c, [calFor as 'from' | 'to']: iso };
            if (next.to < next.from) { if (calFor === 'from') next.to = iso; else next.from = iso; }
            return next;
          });
          setCalFor(null);
        }}
        onClose={() => setCalFor(null)}
      />
    </View>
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
  container: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12,
    paddingTop: HEADER_TOP_PADDING, paddingBottom: 8, backgroundColor: Colors.white,
  },
  title: { fontSize: 18, fontWeight: '700', color: Colors.text },
  subtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  content: { padding: 12, gap: 10, paddingBottom: 90 },
  seg: { flexDirection: 'row', backgroundColor: Colors.gray100, borderRadius: 10, padding: 3 },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  segOn: { backgroundColor: Colors.white },
  segText: { fontSize: 12, fontWeight: '600', color: Colors.gray500 },
  segTextOn: { color: Colors.primaryDark },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: Colors.gray100 },
  chipOn: { backgroundColor: Colors.primaryLight },
  chipText: { fontSize: 12, fontWeight: '700', color: Colors.gray600 },
  chipTextOn: { color: Colors.primaryDark },
  periodText: { fontSize: 12, color: Colors.textSecondary },
  dates: { flexDirection: 'row', gap: 8 },
  dateBtn: { flex: 1, backgroundColor: Colors.white, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, padding: 10 },
  dateLabel: { fontSize: 11, color: Colors.gray500, fontWeight: '600' },
  dateValue: { fontSize: 15, fontWeight: '700', color: Colors.text, marginTop: 2 },
  paramsHead: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.white, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, padding: 10 },
  paramsTitle: { fontSize: 13, fontWeight: '700', color: Colors.text },
  paramsSummary: { flex: 1, fontSize: 11, color: Colors.textSecondary, textAlign: 'right' },
  paramsBox: { backgroundColor: Colors.white, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, padding: 10, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  param: { width: '48%', gap: 3 },
  paramLabel: { fontSize: 11, color: Colors.gray600, fontWeight: '600' },
  paramInput: { borderWidth: 1, borderColor: Colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, color: Colors.text, minWidth: 0, width: '100%' as any },
  empty: { textAlign: 'center', color: Colors.gray400, padding: 30, fontSize: 14 },
  section: { fontSize: 12, fontWeight: '700', color: Colors.gray700, textTransform: 'uppercase', marginTop: 6 },
  warn: { borderLeftWidth: 4, borderRadius: 8, padding: 10, gap: 2 },
  warnTitle: { fontSize: 13, fontWeight: '700', color: Colors.text },
  warnDetail: { fontSize: 12, color: Colors.textSecondary, lineHeight: 17 },
  counts: { fontSize: 11, color: Colors.gray500 },
  band: { flexDirection: 'row', gap: 8 },
  bandCol: { flex: 1, backgroundColor: Colors.white, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, padding: 10, gap: 2 },
  bandLabel: { fontSize: 11, color: Colors.gray500, fontWeight: '600' },
  bandPrice: { fontSize: 20, fontWeight: '800', color: Colors.text },
  bandWho: { fontSize: 11, color: Colors.textSecondary },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'stretch', borderWidth: 1, borderColor: Colors.border,
    borderRadius: 10, paddingHorizontal: 12, backgroundColor: Colors.white,
  },
  rs: { fontSize: 16, color: Colors.gray500, fontWeight: '600' },
  input: { flex: 1, minWidth: 0, width: '100%' as any, fontSize: 22, fontWeight: '700', color: Colors.text, paddingVertical: 8 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: Colors.gray100 },
  quickText: { fontSize: 12, fontWeight: '700', color: Colors.gray700 },
  table: { backgroundColor: Colors.white, borderRadius: 12, borderWidth: 1, borderColor: Colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  name: { fontSize: 13, fontWeight: '600', color: Colors.text },
  rowSub: { fontSize: 11, color: Colors.gray500, marginTop: 1 },
  earn: { fontSize: 14, fontWeight: '800' },
  legend: { fontSize: 11, color: Colors.gray400 },
  save: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 12 },
  saveOff: { backgroundColor: Colors.gray300 },
  saveText: { color: Colors.white, fontWeight: '700', fontSize: 14 },
});
