import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createPendingActivity, normName } from '../../lib/pendingActivities';
import { syncPending } from '../../lib/sync';
import { Activity } from '../../types';
import { Select } from '../ui/Select';
import { Sheet } from '../ui/Sheet';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Colors } from '../../constants/colors';

interface Props {
  activities: Activity[];
  reload: () => Promise<void> | void;
  value: string;
  onChange: (id: string) => void;
  error?: string;
  required?: boolean;
  /** Ids de atividades sugeridas (aparecem no topo, antes da lista alfabética). */
  suggestedIds?: string[];
}

/** Seleção de atividade com atalho "+ Nova atividade" (cria sem sair da tela). */
export function ActivitySelect({ activities, reload, value, onChange, error, required, suggestedIds }: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [hasQty, setHasQty] = useState(false);
  const [unit, setUnit] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  async function create() {
    const n = name.trim();
    if (!n) return setErr('Informe o nome da atividade');
    // já existe com esse nome: usa a existente (sem duplicar)
    const same = activities.find((a) => normName(a.name) === normName(n));
    if (same) {
      onChange(same.id);
      setOpen(false);
      return;
    }
    setSaving(true);
    try {
      // vale com ou sem internet: fica guardada no aparelho e é enviada antes dos lançamentos
      const p = await createPendingActivity(n, hasQty, unit);
      await reload();
      onChange(p.id);
      setOpen(false);
      syncPending().catch(() => {});
    } catch (e: any) {
      setErr(e?.message ?? 'Não foi possível criar a atividade.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Select
        label="Atividade"
        placeholder="Selecionar atividade..."
        options={activities.map((a) => ({ label: a.name, value: a.id }))}
        value={value}
        onChange={onChange}
        error={error}
        required={required}
        pinned={suggestedIds}
        createLabel="+ Nova atividade"
        onCreate={(q) => {
          setName(q);
          setHasQty(false);
          setUnit('');
          setErr('');
          setOpen(true);
        }}
      />
      <Sheet visible={open} title="Nova atividade" onClose={() => setOpen(false)}>
        <Input label="Nome da atividade" value={name} onChangeText={(v) => { setName(v); setErr(''); }} placeholder="Ex: Colheita de Batata" required />
        <Pressable style={styles.row} onPress={() => setHasQty((v) => !v)}>
          <View style={[styles.box, hasQty && styles.boxOn]}>
            {hasQty && <Ionicons name="checkmark" size={12} color={Colors.white} />}
          </View>
          <Text style={styles.rowText}>Pagar por quantidade (cria o campo "Quantidade")</Text>
        </Pressable>
        {hasQty && (
          <Input label="Unidade (opcional)" value={unit} onChangeText={setUnit} placeholder="Ex: caixas, kg, metros..." />
        )}
        <Text style={styles.note}>Campos extras e outras configurações podem ser ajustados depois em Atividades.</Text>
        {err ? <Text style={styles.err}>{err}</Text> : null}
        <Button title="Criar e usar" onPress={create} loading={saving} fullWidth size="lg" />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: Colors.gray400, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.white },
  boxOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  rowText: { flex: 1, fontSize: 14, color: Colors.text },
  note: { fontSize: 12, color: Colors.textSecondary },
  err: { fontSize: 13, color: Colors.danger, fontWeight: '600' },
});
