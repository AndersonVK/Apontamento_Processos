import { useGoBack } from '../../../lib/nav';
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../../lib/supabase';
import { useActivities } from '../../../hooks/useActivities';
import { useProjects } from '../../../hooks/useProjects';
import { Sheet } from '../../../components/ui/Sheet';
import { PrecosMenu } from '../../../components/precos/PrecosMenu';
import { Select } from '../../../components/ui/Select';
import { Input } from '../../../components/ui/Input';
import { Button } from '../../../components/ui/Button';
import { formatPrice, parsePrice, priceToText } from '../../../lib/pricing';
import { sanitizeNumberInput } from '../../../lib/numbers';
import { showMessage, confirmAction } from '../../../lib/dialog';
import { Colors } from '../../../constants/colors';
import { HEADER_TOP_PADDING } from '../../../constants/layout';

interface Ref {
  id: string;
  activity_id: string;
  project_id: string | null;
  unit_value: number;
  activity?: { name: string } | null;
  project?: { name: string } | null;
}

export default function ReferenciasScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const { activities } = useActivities();
  const { projects } = useProjects(true);
  const [refs, setRefs] = useState<Ref[]>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<Ref | 'new' | null>(null);
  const [activityId, setActivityId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [value, setValue] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('activity_reference_prices')
      .select('id, activity_id, project_id, unit_value, activity:activities(name), project:projects(name)')
      .order('updated_at', { ascending: true });
    if (!error) setRefs(((data as any[]) ?? []).sort((a, b) => (a.activity?.name ?? '').localeCompare(b.activity?.name ?? '')) as Ref[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  function openNew() {
    setEdit('new'); setActivityId(''); setProjectId(''); setValue(''); setErrors({});
  }
  function openEdit(r: Ref) {
    setEdit(r); setActivityId(r.activity_id); setProjectId(r.project_id ?? ''); setValue(priceToText(Number(r.unit_value))); setErrors({});
  }

  async function save() {
    const errs: Record<string, string> = {};
    if (!activityId) errs.activity = 'Escolha a atividade';
    const v = parsePrice(value);
    if (v === null) errs.value = 'Informe o valor';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      let q = supabase.from('activity_reference_prices').select('id').eq('activity_id', activityId);
      q = projectId ? q.eq('project_id', projectId) : q.is('project_id', null);
      const { data: existing, error: e1 } = await q.maybeSingle();
      if (e1) throw e1;
      const res = existing
        ? await supabase.from('activity_reference_prices').update({ unit_value: v }).eq('id', (existing as any).id)
        : await supabase.from('activity_reference_prices').insert({ activity_id: activityId, project_id: projectId || null, unit_value: v });
      if (res.error) throw res.error;
      setEdit(null);
      load();
    } catch (e: any) {
      showMessage('Não foi possível salvar', e?.message ?? 'Erro');
    } finally {
      setSaving(false);
    }
  }

  async function remove(r: Ref) {
    if (!(await confirmAction('Remover', 'Remover este preço de referência?', 'Remover', true))) return;
    const { error } = await supabase.from('activity_reference_prices').delete().eq('id', r.id);
    if (error) { showMessage('Erro', error.message); return; }
    setEdit(null);
    load();
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={() => goBack()} hitSlop={10} accessibilityLabel="Voltar">
          <Ionicons name="chevron-back" size={22} color={Colors.gray700} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Preços de referência</Text>
          <Text style={styles.subtitle}>Ponto de partida de cada tarefa. O preço do dia é sempre confirmado por você.</Text>
        </View>
        <PrecosMenu current="referencias" />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Button title="Adicionar referência" onPress={openNew} fullWidth />
        {refs.map((r) => (
          <Pressable key={r.id} style={styles.row} onPress={() => openEdit(r)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{r.activity?.name ?? 'Atividade'}</Text>
              <Text style={styles.sub}>{r.project?.name ?? 'Todos os projetos'}</Text>
            </View>
            <Text style={styles.price}>{formatPrice(Number(r.unit_value))}</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.gray300} />
          </Pressable>
        ))}
        {!loading && refs.length === 0 && (
          <Text style={styles.empty}>Nenhuma referência cadastrada. Sem referência, a tela de preços sugere o preço do último dia.</Text>
        )}
      </ScrollView>

      <Sheet visible={!!edit} title={edit === 'new' ? 'Nova referência' : 'Editar referência'} onClose={() => setEdit(null)}>
        <Select
          label="Atividade"
          placeholder="Selecionar atividade..."
          options={activities.map((a) => ({ label: a.name, value: a.id }))}
          value={activityId}
          onChange={(v) => { setActivityId(v); setErrors({}); }}
          error={errors.activity}
          required
        />
        <Select
          label="Projeto"
          placeholder="Todos os projetos"
          options={[{ label: 'Todos os projetos', value: '' }, ...projects.map((p) => ({ label: p.name, value: p.id }))]}
          value={projectId}
          onChange={setProjectId}
        />
        <Input
          label="Valor de referência (R$)"
          value={value}
          onChangeText={(t) => { setValue(sanitizeNumberInput(t).replace('.', ',')); setErrors({}); }}
          keyboardType="decimal-pad"
          inputMode="decimal"
          error={errors.value}
          required
        />
        <Button title="Salvar" onPress={save} loading={saving} fullWidth size="lg" />
        {edit && edit !== 'new' && <Button title="Remover" onPress={() => remove(edit)} variant="danger" fullWidth />}
      </Sheet>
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
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: Colors.white, borderRadius: 12,
    padding: 14, borderWidth: 1, borderColor: Colors.border,
  },
  name: { fontSize: 14, fontWeight: '600', color: Colors.text },
  sub: { fontSize: 12, color: Colors.textSecondary, marginTop: 1 },
  price: { fontSize: 15, fontWeight: '700', color: Colors.text },
  empty: { textAlign: 'center', color: Colors.gray400, padding: 30, fontSize: 13 },
});
