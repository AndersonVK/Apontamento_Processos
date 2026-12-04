import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import NetInfo from '@react-native-community/netinfo';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../../lib/supabase';
import { usePricingDay, usePricingPending } from '../../../hooks/usePricing';
import { DateBar } from '../../../components/apontamento/DateBar';
import { CalendarSheet } from '../../../components/apontamento/CalendarSheet';
import { GroupCard } from '../../../components/precos/GroupCard';
import { PersonPriceSheet } from '../../../components/precos/PersonPriceSheet';
import {
  PricingGroup, PricingPerson, groupKey, groupState, groupStats, parsePrice, personPrice,
  priceToText, suggestedPrice, formatMoney,
} from '../../../lib/pricing';
import { localDateIso } from '../../../lib/date';
import { showMessage, confirmAction } from '../../../lib/dialog';
import { Colors } from '../../../constants/colors';
import { HEADER_TOP_PADDING } from '../../../constants/layout';

export default function PrecosScreen() {
  const router = useRouter();
  const [date, setDate] = useState(localDateIso());
  const [calendarOpen, setCalendarOpen] = useState(false);
  const { groups, loading, error, offline, reload } = usePricingDay(date);
  const [saved, setSaved] = useState(0);
  const pending = usePricingPending(`${date}:${saved}`).filter((d) => d !== date);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [personFor, setPersonFor] = useState<{ g: PricingGroup; p: PricingPerson } | null>(null);

  useFocusEffect(useCallback(() => { reload(); }, [reload]));

  // ao trocar de dia, recomeça com as sugestões do novo dia
  useEffect(() => { setInputs({}); setExpanded(null); }, [date]);
  // grupos sem nada digitado ainda recebem a sugestão (último preço ou referência)
  useEffect(() => {
    setInputs((cur) => {
      const next = { ...cur };
      let changed = false;
      for (const g of groups) {
        const k = groupKey(g);
        if (next[k] === undefined) {
          next[k] = priceToText(suggestedPrice(g));
          changed = true;
        }
      }
      return changed ? next : cur;
    });
  }, [groups]);

  const rows = useMemo(
    () =>
      groups.map((g) => {
        const input = inputs[groupKey(g)] ?? '';
        const price = parsePrice(input);
        return { g, input, state: groupState(g, input), stats: groupStats(g, price) };
      }),
    [groups, inputs]
  );
  const toConfirm = rows.filter((r) => r.state === 'suggested' || r.state === 'changed');
  const confirmed = rows.filter((r) => r.state === 'confirmed').length;
  const totalCost = rows.reduce((a, r) => a + r.stats.cost, 0);

  async function online(): Promise<boolean> {
    const net = await NetInfo.fetch();
    if (net.isConnected === false) {
      showMessage('Sem internet', 'Para salvar preços é preciso estar conectado.');
      return false;
    }
    return true;
  }

  async function saveOne(g: PricingGroup) {
    const v = parsePrice(inputs[groupKey(g)] ?? '');
    if (v === null || !(await online())) return;
    setBusy(groupKey(g));
    const { error: err } = await supabase.rpc('set_daily_price', {
      p_date: date, p_activity: g.activity_id, p_project: g.project_id, p_basis: g.basis, p_value: v,
    });
    setBusy(null);
    if (err) { showMessage('Não foi possível salvar', err.message); return; }
    setSaved((n) => n + 1);
    reload();
  }

  async function confirmAll() {
    if (!toConfirm.length || !(await online())) return;
    const ok = await confirmAction('Confirmar preços', `Confirmar o preço de ${toConfirm.length} grupo(s) como estão na tela?`, 'Confirmar');
    if (!ok) return;
    setBusy('all');
    const items = toConfirm.map((r) => ({ activity_id: r.g.activity_id, project_id: r.g.project_id, basis: r.g.basis, value: parsePrice(r.input) }));
    const { error: err } = await supabase.rpc('confirm_daily_prices', { p_date: date, p_items: items });
    setBusy(null);
    if (err) { showMessage('Não foi possível confirmar', err.message); return; }
    setSaved((n) => n + 1);
    reload();
  }

  async function savePerson(value: number | null) {
    if (!personFor || !(await online())) return;
    const { g, p } = personFor;
    const { error: err } = await supabase.rpc('set_person_price', {
      p_date: date, p_activity: g.activity_id, p_project: g.project_id, p_basis: g.basis, p_employee: p.employee_id, p_value: value,
    });
    if (err) { showMessage('Não foi possível salvar', err.message); return; }
    setPersonFor(null);
    setSaved((n) => n + 1);
    reload();
  }

  const personGroupPrice = personFor ? parsePrice(inputs[groupKey(personFor.g)] ?? '') : null;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Preços do dia</Text>
          <Text style={styles.subtitle}>
            {groups.length === 0 ? 'Nenhum apontamento neste dia' : `${confirmed} de ${groups.length} confirmados · custo R$ ${formatMoney(totalCost, 0)}`}
          </Text>
        </View>
        <Pressable style={styles.refBtn} onPress={() => router.push('/precos/referencias')} accessibilityLabel="Preços de referência">
          <Ionicons name="pricetag-outline" size={16} color={Colors.primaryDark} />
          <Text style={styles.refBtnText}>Referências</Text>
        </Pressable>
      </View>

      <DateBar date={date} onChange={setDate} onOpenCalendar={() => setCalendarOpen(true)} />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        keyboardShouldPersistTaps="handled"
      >
        {pending.length > 0 && (
          <Pressable style={[styles.banner, { backgroundColor: Colors.warningLight }]} onPress={() => setDate(pending[0])}>
            <Text style={[styles.bannerText, { color: '#b45309' }]}>
              {pending.length === 1 ? '1 dia anterior com preço pendente' : `${pending.length} dias anteriores com preço pendente`}:{' '}
              {pending.slice(0, 4).map((d) => d.split('-').reverse().slice(0, 2).join('/')).join(', ')}
              {pending.length > 4 ? '…' : ''}
            </Text>
            <Text style={styles.bannerLink}>Abrir</Text>
          </Pressable>
        )}
        {offline && (
          <View style={[styles.banner, { backgroundColor: Colors.gray100 }]}>
            <Text style={[styles.bannerText, { color: Colors.gray600 }]}>Sem internet: mostrando a última cópia. Para salvar é preciso estar conectado.</Text>
          </View>
        )}
        {error ? (
          <View style={[styles.banner, { backgroundColor: Colors.dangerLight }]}>
            <Text style={[styles.bannerText, { color: Colors.danger }]}>{error}</Text>
          </View>
        ) : null}

        {toConfirm.length > 0 && (
          <Pressable style={[styles.confirmAll, busy === 'all' && { opacity: 0.6 }]} disabled={busy === 'all'} onPress={confirmAll}>
            <Ionicons name="checkmark-done" size={18} color={Colors.white} />
            <Text style={styles.confirmAllText}>Confirmar todos ({toConfirm.length})</Text>
          </Pressable>
        )}

        {rows.map(({ g, input, state, stats }) => {
          const k = groupKey(g);
          return (
            <GroupCard
              key={k}
              group={g}
              input={input}
              state={state}
              stats={stats}
              expanded={expanded === k}
              saving={busy === k}
              onInput={(t) => setInputs((cur) => ({ ...cur, [k]: t }))}
              onToggle={() => setExpanded((cur) => (cur === k ? null : k))}
              onSave={() => saveOne(g)}
              onPerson={(p) => setPersonFor({ g, p })}
            />
          );
        })}

        {!loading && groups.length === 0 && <Text style={styles.empty}>Sem apontamentos neste dia.</Text>}
        {groups.length > 0 && <Text style={styles.foot}>* Ganho por mês = ganho por hora × 8 h × 22 dias, se a pessoa fizesse sempre esta tarefa.</Text>}
      </ScrollView>

      <CalendarSheet
        visible={calendarOpen}
        selected={date}
        teamId={null}
        showMarks={false}
        onSelect={(iso) => { setDate(iso); setCalendarOpen(false); }}
        onClose={() => setCalendarOpen(false)}
      />

      <PersonPriceSheet
        visible={!!personFor}
        personName={personFor?.p.name ?? ''}
        groupName={personFor ? `${personFor.g.activity_name} · ${personFor.g.project_name}` : ''}
        groupPrice={personGroupPrice}
        currentPrice={personFor ? personPrice(personFor.p, personGroupPrice) : null}
        isException={!!personFor?.p.is_exception}
        onClose={() => setPersonFor(null)}
        onSave={(v) => savePerson(v)}
        onReset={() => savePerson(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16,
    paddingTop: HEADER_TOP_PADDING, paddingBottom: 8, backgroundColor: Colors.white,
  },
  title: { fontSize: 18, fontWeight: '700', color: Colors.text },
  subtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  refBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8,
    borderRadius: 10, backgroundColor: Colors.primaryLight,
  },
  refBtnText: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  content: { padding: 12, gap: 10, paddingBottom: 90 },
  banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 10, borderRadius: 10 },
  bannerText: { flex: 1, fontSize: 12, fontWeight: '600' },
  bannerLink: { color: Colors.primaryDark, fontWeight: '700', fontSize: 12 },
  confirmAll: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 13,
  },
  confirmAllText: { color: Colors.white, fontWeight: '700', fontSize: 15 },
  empty: { textAlign: 'center', color: Colors.gray400, padding: 40, fontSize: 14 },
  foot: { fontSize: 11, color: Colors.gray400, textAlign: 'center', marginTop: 4 },
});
