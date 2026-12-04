import React from 'react';
import { View, Text, Pressable, StyleSheet, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  PricingGroup, PricingPerson, GroupStats, GroupState, adjustPrice, formatMoney, formatPrice,
  hourlyEarning, monthlyEarning, parsePrice, personPrice, priceToText,
} from '../../lib/pricing';
import { sanitizeNumberInput } from '../../lib/numbers';
import { Colors } from '../../constants/colors';

const STATE: Record<GroupState, { label: string; bg: string; fg: string }> = {
  confirmed: { label: 'Confirmado', bg: Colors.primaryLight, fg: Colors.primaryDark },
  changed: { label: 'Alterado', bg: Colors.warningLight, fg: '#b45309' },
  suggested: { label: 'Sugerido', bg: Colors.gray100, fg: Colors.gray600 },
  empty: { label: 'Sem preço', bg: Colors.dangerLight, fg: Colors.danger },
};

const shortDate = (iso: string | null) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');

interface Props {
  group: PricingGroup;
  input: string;
  state: GroupState;
  stats: GroupStats;
  expanded: boolean;
  saving: boolean;
  onInput: (text: string) => void;
  onToggle: () => void;
  onSave: () => void;
  onPerson: (p: PricingPerson) => void;
}

export function GroupCard({ group: g, input, state, stats, expanded, saving, onInput, onToggle, onSave, onPerson }: Props) {
  const st = STATE[state];
  const price = parsePrice(input);
  const unitLabel = g.has_qty ? (g.unit ? `por ${g.unit.replace(/s$/, '')}` : 'por unidade') : 'por hora';
  const base = g.ref_price ?? g.prev_price ?? price;
  const prod = stats.productivityPct;

  return (
    <View style={styles.card}>
      <Pressable onPress={onToggle} style={styles.top}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{g.activity_name}</Text>
          {g.activity_has_qty && !g.has_qty && (
            <Text style={styles.byHour}>Sem quantidade: pagar por hora</Text>
          )}
          <Text style={styles.sub}>
            {g.project_name} · {stats.people} {stats.people === 1 ? 'pessoa' : 'pessoas'} ·{' '}
            {g.has_qty ? `${formatMoney(stats.totalQty ?? 0, 0)} ${g.unit ?? 'un.'}` : `${formatMoney(stats.totalHours, 1)} h`}
          </Text>
        </View>
        <View style={[styles.chip, { backgroundColor: st.bg }]}>
          <Text style={[styles.chipText, { color: st.fg }]}>{st.label}</Text>
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray400} />
      </Pressable>

      {prod !== null && (
        <Text style={[styles.line, { color: prod >= 0 ? Colors.primaryDark : '#b45309' }]}>
          Produção {prod >= 0 ? '▲' : '▼'} {Math.abs(prod)}% {prod >= 0 ? 'acima' : 'abaixo'} da média dos dias anteriores
        </Text>
      )}

      <View style={styles.earn}>
        <View style={styles.earnCol}>
          <Text style={styles.earnLabel}>Ganho por hora</Text>
          <Text style={styles.earnMain}>{stats.avg === null ? '—' : `R$ ${formatMoney(stats.avg)}`}</Text>
          {stats.min !== null && stats.max !== null && g.people.length > 1 && (
            <Text style={styles.earnSub}>mín {formatMoney(stats.min)} · máx {formatMoney(stats.max)}</Text>
          )}
        </View>
        <View style={styles.earnCol}>
          <Text style={styles.earnLabel}>Ganho por mês*</Text>
          <Text style={styles.earnMain}>{stats.monthlyAvg === null ? '—' : `R$ ${formatMoney(stats.monthlyAvg, 0)}`}</Text>
          <Text style={styles.earnSub}>média da equipe</Text>
        </View>
        <View style={styles.earnCol}>
          <Text style={styles.earnLabel}>Custo do dia</Text>
          <Text style={styles.earnMain}>R$ {formatMoney(stats.cost, 0)}</Text>
        </View>
      </View>

      <View style={styles.refs}>
        <Text style={styles.ref}>Referência: {formatPrice(g.ref_price)}</Text>
        <Text style={styles.ref}>
          Último dia: {formatPrice(g.prev_price)}{g.prev_date ? ` (${shortDate(g.prev_date)})` : ''}
        </Text>
      </View>
      {g.history.length > 1 && (
        <Text style={styles.hist}>Últimos: {g.history.slice(-5).map((h) => priceToText(h.value)).join(' · ')}</Text>
      )}

      <View style={styles.priceRow}>
        <Text style={styles.priceLabel}>Preço de hoje ({unitLabel})</Text>
        <View style={styles.inputBox}>
          <Text style={styles.rs}>R$</Text>
          <TextInput
            style={styles.input}
            value={input}
            onChangeText={(t) => onInput(sanitizeNumberInput(t).replace('.', ','))}
            keyboardType="decimal-pad"
            inputMode="decimal"
            placeholder="0,00"
            placeholderTextColor={Colors.gray400}
            accessibilityLabel={`Preço de ${g.activity_name} ${g.project_name}`}
          />
        </View>
      </View>

      <View style={styles.quick}>
        {[-10, -5, 5, 10].map((pct) => (
          <Pressable
            key={pct}
            style={styles.quickBtn}
            disabled={base === null}
            onPress={() => base !== null && onInput(priceToText(adjustPrice(base, pct)))}
          >
            <Text style={styles.quickText}>{pct > 0 ? `+${pct}%` : `${pct}%`}</Text>
          </Pressable>
        ))}
        {g.prev_price !== null && (
          <Pressable style={styles.quickBtn} onPress={() => onInput(priceToText(g.prev_price))}>
            <Text style={styles.quickText}>Igual ao último</Text>
          </Pressable>
        )}
        {g.ref_price !== null && (
          <Pressable style={styles.quickBtn} onPress={() => onInput(priceToText(g.ref_price))}>
            <Text style={styles.quickText}>Referência</Text>
          </Pressable>
        )}
      </View>
      {base !== null && <Text style={styles.baseNote}>Os botões de % usam a base {formatPrice(base)}.</Text>}

      <Pressable
        style={[styles.save, (state === 'confirmed' || state === 'empty' || saving) && styles.saveOff]}
        disabled={state === 'confirmed' || state === 'empty' || saving}
        onPress={onSave}
      >
        <Ionicons name="checkmark" size={16} color={Colors.white} />
        <Text style={styles.saveText}>{saving ? 'Salvando...' : state === 'confirmed' ? 'Confirmado' : 'Confirmar preço'}</Text>
      </Pressable>

      {expanded && (
        <View style={styles.people}>
          <Text style={styles.peopleTitle}>Por pessoa</Text>
          {g.people.map((p) => {
            const hourly = hourlyEarning(g, p, price);
            const monthly = monthlyEarning(hourly);
            const pp = personPrice(p, price);
            return (
              <Pressable key={p.employee_id} style={styles.person} onPress={() => onPerson(p)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.personName} numberOfLines={1}>{p.name}</Text>
                  <Text style={styles.personSub}>
                    {g.has_qty ? `${formatMoney(p.qty ?? 0, 0)} ${g.unit ?? 'un.'} em ${formatMoney(p.hours, 1)} h` : `${formatMoney(p.hours, 1)} h`}
                    {p.is_exception ? `  ·  preço próprio ${formatPrice(pp)}` : ''}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.personEarn}>{hourly === null ? '—' : `R$ ${formatMoney(hourly)}/h`}</Text>
                  <Text style={styles.personSub}>{monthly === null ? '' : `R$ ${formatMoney(monthly, 0)}/mês*`}</Text>
                </View>
                <Ionicons name={p.is_exception ? 'create' : 'create-outline'} size={16} color={p.is_exception ? Colors.warning : Colors.gray400} />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '700', color: Colors.text },
  byHour: { fontSize: 11, fontWeight: '700', color: '#b45309', marginTop: 1 },
  sub: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  chip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  chipText: { fontSize: 11, fontWeight: '700' },
  line: { fontSize: 12, fontWeight: '600' },
  earn: { flexDirection: 'row', gap: 8, backgroundColor: Colors.gray50, borderRadius: 10, padding: 10 },
  earnCol: { flex: 1 },
  earnLabel: { fontSize: 10, color: Colors.gray500, fontWeight: '600', textTransform: 'uppercase' },
  earnMain: { fontSize: 15, fontWeight: '700', color: Colors.text, marginTop: 2 },
  earnSub: { fontSize: 10, color: Colors.gray500, marginTop: 1 },
  refs: { flexDirection: 'row', justifyContent: 'space-between' },
  ref: { fontSize: 12, color: Colors.textSecondary },
  hist: { fontSize: 11, color: Colors.gray500 },
  priceRow: { gap: 4 },
  priceLabel: { fontSize: 12, fontWeight: '700', color: Colors.gray700 },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'stretch', borderWidth: 1, borderColor: Colors.border,
    borderRadius: 10, paddingHorizontal: 12, backgroundColor: Colors.white,
  },
  rs: { fontSize: 16, color: Colors.gray500, fontWeight: '600' },
  input: { flex: 1, minWidth: 0, width: '100%' as any, fontSize: 22, fontWeight: '700', color: Colors.text, paddingVertical: 8 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: Colors.gray100 },
  quickText: { fontSize: 12, fontWeight: '700', color: Colors.gray700 },
  baseNote: { fontSize: 11, color: Colors.gray400 },
  save: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 11,
  },
  saveOff: { backgroundColor: Colors.gray300 },
  saveText: { color: Colors.white, fontWeight: '700', fontSize: 14 },
  people: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border, paddingTop: 8, gap: 2 },
  peopleTitle: { fontSize: 11, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', marginBottom: 2 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 },
  personName: { fontSize: 13, fontWeight: '600', color: Colors.text },
  personSub: { fontSize: 11, color: Colors.gray500, marginTop: 1 },
  personEarn: { fontSize: 13, fontWeight: '700', color: Colors.text },
});
