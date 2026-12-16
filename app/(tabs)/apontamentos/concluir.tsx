import { useGoBack } from '../../../lib/nav';
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, TextInput } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../contexts/AuthContext';
import { useDayLocked, LOCKED_MESSAGE } from '../../../hooks/useDayLocked';
import { notifyQueueChange } from '../../../lib/sync';
import { durationMinutes, formatDateBr, shortTime } from '../../../lib/date';
import { finalizeNumber, sanitizeNumberInput, displayNumber } from '../../../lib/numbers';
import { QTY_FIELD_NAME } from '../../../lib/payBasis';
import { TimePicker } from '../../../components/ui/TimePicker';
import { Button } from '../../../components/ui/Button';
import { Colors } from '../../../constants/colors';
import { showMessage } from '../../../lib/dialog';

interface Item {
  id: string;
  start: string;
  open: boolean;
  employee: string;
  activity: string;
  project: string;
  groupKey: string;
  qtyFieldId: string | null;
  qtyUnit: string | null;
  qtyFvId: string | null;
  needsQty: boolean;
}

/** Conclui apontamentos em andamento / sem quantidade: término (de todos ou de cada um) e quantidade individual. */
export default function ConcluirScreen() {
  const params = useLocalSearchParams<{ team_id?: string; date?: string }>();
  const date = params.date ?? '';
  const teamId = params.team_id ?? '';
  const goBack = useGoBack();
  const { profile } = useAuth();
  const locked = useDayLocked(date || undefined);

  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [groupEnd, setGroupEnd] = useState<Record<string, string>>({});
  const [ownEnd, setOwnEnd] = useState<Record<string, string>>({});
  const [qty, setQty] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!profile || !date || !teamId) return;
    let q = supabase
      .from('apontamentos')
      .select(`
        id, start_time, end_time, no_quantity, leader_id,
        employee:employees(id, name),
        project:projects(id, name),
        activity:activities(id, name, fields:activity_fields(id, name, unit)),
        field_values:apontamento_field_values(id, field_id, value)
      `)
      .eq('work_date', date)
      .or(`team_id.eq.${teamId},leader_team_id.eq.${teamId}`)
      .order('start_time');
    if (profile.role === 'leader') q = q.eq('leader_id', profile.id);
    const { data, error } = await q;
    if (error) {
      showMessage('Erro', error.message);
      setLoading(false);
      return;
    }
    const list: Item[] = [];
    for (const a of (data ?? []) as any[]) {
      const qf = (a.activity?.fields ?? []).find((f: any) => f.name === QTY_FIELD_NAME) ?? null;
      const fv = qf ? (a.field_values ?? []).find((v: any) => v.field_id === qf.id) : null;
      const needsQty = !!qf && !a.no_quantity && !String(fv?.value ?? '').trim();
      const open = !a.end_time;
      if (!open && !needsQty) continue;
      list.push({
        id: a.id,
        start: shortTime(a.start_time),
        open,
        employee: a.employee?.name ?? 'Funcionário',
        activity: a.activity?.name ?? 'Atividade',
        project: a.project?.name ?? 'Projeto',
        groupKey: `${a.activity?.id}|${a.project?.id}|${shortTime(a.start_time)}`,
        qtyFieldId: qf?.id ?? null,
        qtyUnit: qf?.unit ?? null,
        qtyFvId: fv?.id ?? null,
        needsQty,
      });
    }
    setItems(list);
    setLoading(false);
  }, [profile?.id, profile?.role, date, teamId]);

  useEffect(() => { load(); }, [load]);

  const groups = Array.from(new Set(items.map((i) => i.groupKey))).map((k) => items.filter((i) => i.groupKey === k));

  async function handleSave() {
    const errs: Record<string, string> = {};
    const jobs: { item: Item; end: string; q: string }[] = [];
    for (const it of items) {
      const end = it.open ? ownEnd[it.id] || groupEnd[it.groupKey] || '' : '';
      const q = it.needsQty ? finalizeNumber(qty[it.id] ?? '') : '';
      if (end && durationMinutes(it.start, end) === null) errs[it.id] = `O término deve ser depois do início (${it.start}).`;
      if (end || q) jobs.push({ item: it, end, q });
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    if (jobs.length === 0) {
      showMessage('Nada a salvar', 'Informe o término ou a quantidade de pelo menos um.');
      return;
    }
    setSaving(true);
    try {
      for (const { item, end, q } of jobs) {
        if (end) {
          const { data, error } = await supabase.from('apontamentos').update({ end_time: end }).eq('id', item.id).select('id');
          if (error) throw error;
          if (!data?.length) throw new Error(`Sem permissão para alterar o apontamento de ${item.employee}.`);
        }
        if (q && item.qtyFieldId) {
          const { error } = item.qtyFvId
            ? await supabase.from('apontamento_field_values').update({ value: q }).eq('id', item.qtyFvId)
            : await supabase.from('apontamento_field_values').insert({ apontamento_id: item.id, field_id: item.qtyFieldId, value: q });
          if (error) throw error;
        }
      }
      notifyQueueChange();
      setQty({});
      setOwnEnd({});
      setGroupEnd({});
      await load();
      showMessage('Salvo', 'Apontamentos atualizados.');
    } catch (e: any) {
      showMessage('Erro', e?.message ?? 'Não foi possível salvar. Precisa de internet.');
      await load();
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <View style={styles.center}><ActivityIndicator color={Colors.primary} /></View>;

  if (items.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={styles.empty}>Nenhum apontamento em andamento ou sem quantidade em {formatDateBr(date)}.</Text>
        <View style={{ height: 12 }} />
        <Button title="Voltar" onPress={goBack} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Concluir apontamentos</Text>
      <Text style={styles.sub}>{formatDateBr(date)} · {items.length} pendente{items.length > 1 ? 's' : ''}</Text>
      <Text style={styles.hint}>
        Preencha só o que já tem. O que ficar em branco continua pendente. A quantidade é sempre de cada pessoa.
      </Text>

      {groups.map((g) => {
        const first = g[0];
        const hasOpen = g.some((i) => i.open);
        return (
          <View key={first.groupKey} style={styles.group}>
            <Text style={styles.groupTitle}>{first.activity}</Text>
            <Text style={styles.groupSub}>{first.project} · início {first.start}</Text>

            {hasOpen && g.length > 1 && (
              <View style={{ marginTop: 6 }}>
                <TimePicker
                  label="Término de todos (em andamento)"
                  value={groupEnd[first.groupKey] ?? ''}
                  onChange={(v) => setGroupEnd((m) => ({ ...m, [first.groupKey]: v }))}
                />
              </View>
            )}

            {g.map((it) => (
              <View key={it.id} style={styles.person}>
                <Text style={styles.name}>{it.employee}</Text>
                <View style={styles.personRow}>
                  {it.open && (
                    <View style={{ flex: 1 }}>
                      <TimePicker
                        label={g.length > 1 ? 'Término (só dele)' : 'Término'}
                        value={ownEnd[it.id] ?? ''}
                        onChange={(v) => setOwnEnd((m) => ({ ...m, [it.id]: v }))}
                      />
                    </View>
                  )}
                  {it.needsQty && (
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>Quantidade{it.qtyUnit ? ` (${it.qtyUnit})` : ''}</Text>
                      <TextInput
                        style={styles.qtyInput}
                        value={displayNumber(qty[it.id] ?? '')}
                        onChangeText={(t) => setQty((m) => ({ ...m, [it.id]: sanitizeNumberInput(t) }))}
                        keyboardType="decimal-pad"
                        placeholder="—"
                        placeholderTextColor={Colors.gray400}
                      />
                    </View>
                  )}
                </View>
                {errors[it.id] ? <Text style={styles.error}>{errors[it.id]}</Text> : null}
              </View>
            ))}
          </View>
        );
      })}

      {locked && <Text style={styles.error}>{LOCKED_MESSAGE}</Text>}
      <Button title="Salvar" onPress={handleSave} loading={saving} disabled={locked} fullWidth size="lg" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  empty: { fontSize: 14, color: Colors.textSecondary, textAlign: 'center' },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text },
  sub: { fontSize: 14, fontWeight: '600', color: Colors.primary, marginTop: -8 },
  hint: { fontSize: 12, color: Colors.textSecondary, lineHeight: 17 },
  group: { backgroundColor: Colors.white, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, padding: 12, gap: 8 },
  groupTitle: { fontSize: 16, fontWeight: '700', color: Colors.text },
  groupSub: { fontSize: 12, color: Colors.textSecondary },
  person: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border, paddingTop: 8, gap: 6 },
  personRow: { flexDirection: 'row', gap: 12 },
  name: { fontSize: 14, fontWeight: '600', color: Colors.text },
  label: { fontSize: 13, fontWeight: '500', color: Colors.textSecondary, marginBottom: 4 },
  qtyInput: {
    borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 12, height: 48,
    fontSize: 16, color: Colors.text, backgroundColor: Colors.white,
  },
  error: { fontSize: 12, color: Colors.danger },
});
