import { useGoBack } from '../../../lib/nav';
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../../contexts/AuthContext';
import { useEmployees } from '../../../hooks/useEmployees';
import { useActivities } from '../../../hooks/useActivities';
import { useProjects } from '../../../hooks/useProjects';
import { useDayLocked, LOCKED_MESSAGE } from '../../../hooks/useDayLocked';
import { submitApontamento, buildMeta } from '../../../lib/apontamentoService';
import { addDaysIso } from '../../../lib/date';
import { crossesMidnight, splitAcrossMidnight, splitFieldValues, totalMinutes } from '../../../lib/midnight';
import { finalizeFieldValues } from '../../../lib/numbers';
import { showMessage } from '../../../lib/dialog';
import { Select } from '../../../components/ui/Select';
import { Button } from '../../../components/ui/Button';
import { TimePicker } from '../../../components/ui/TimePicker';
import { Card } from '../../../components/ui/Card';
import { DynamicFields } from '../../../components/apontamento/DynamicFields';
import { ActivitySelect } from '../../../components/apontamento/ActivitySelect';
import { NoQuantityRow } from '../../../components/apontamento/NoQuantityRow';
import { quantityFieldOf, visibleFields, dropQuantityValue, relaxQuantity } from '../../../lib/payBasis';
import { Colors } from '../../../constants/colors';

export default function BatchApontamentoScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const params = useLocalSearchParams<{
    employees: string;
    work_date: string;
    start_time?: string;
    end_time?: string;
  }>();
  const { profile } = useAuth();
  const { employees } = useEmployees(false);
  const { activities, reload: reloadAct } = useActivities();
  const { projects, loading: loadingProj } = useProjects();

  const [remaining, setRemaining] = useState<string[]>((params.employees ?? '').split(',').filter(Boolean));
  const locked = useDayLocked(params.work_date);
  const [projectId, setProjectId] = useState('');
  const [activityId, setActivityId] = useState('');
  const [start, setStart] = useState(params.start_time ?? '07:00');
  const [end, setEnd] = useState(params.end_time ?? '');
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [noQty, setNoQty] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const doneParts = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!loadingProj && projectId && !projects.some((p) => p.id === projectId)) setProjectId('');
  }, [loadingProj, projects]);

  const activity = activities.find((a) => a.id === activityId);
  const fields = activity?.fields ?? [];
  const qtyField = quantityFieldOf(fields);
  const isNoQty = (id: string) => !!qtyField && !!noQty[id];
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? 'Funcionário';

  function setValue(empId: string, fieldId: string, v: string) {
    setValues((all) => ({ ...all, [empId]: { ...(all[empId] ?? {}), [fieldId]: v } }));
    setErrors((e) => ({ ...e, [`${empId}:${fieldId}`]: '' }));
  }

  function copyFirstToAll() {
    const first = values[remaining[0]] ?? {};
    setValues(Object.fromEntries(remaining.map((id) => [id, { ...first }])));
    const firstNo = !!noQty[remaining[0]];
    setNoQty(Object.fromEntries(remaining.map((id) => [id, firstNo])));
  }

  function validate(): boolean {
    const errs: Record<string, string> = {};
    if (!projectId) errs.project = 'Selecione um projeto';
    if (!activityId) errs.activity = 'Selecione uma atividade';
    if (!start) errs.time = 'Informe o horário de início';
    else if (end && totalMinutes(start, end) === null) errs.time = 'O término deve ser diferente do início';
    for (const id of remaining) {
      for (const f of relaxQuantity(visibleFields(fields, isNoQty(id)))) {
        if (f.required && !(finalizeFieldValues(fields, values[id] ?? {})[f.id] ?? '')) errs[`${id}:${f.id}`] = 'Obrigatório';
      }
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSave() {
    if (!validate() || !profile) return;
    setSaving(true);
    const failed: { id: string; message: string }[] = [];
    for (const id of remaining) {
      try {
        const noQ = isNoQty(id);
        const fv = dropQuantityValue(fields, finalizeFieldValues(visibleFields(fields, noQ), values[id] ?? {}), noQ);
        // passou da meia-noite: dois lançamentos por funcionário (partes já salvas não se repetem)
        const parts = splitAcrossMidnight(start, end);
        const byPart = splitFieldValues(fields, fv, parts);
        for (let i = doneParts.current[id] ?? 0; i < parts.length; i++) {
          await submitApontamento(
            {
              employee_id: id,
              activity_id: activityId,
              project_id: projectId,
              work_date: parts[i].dayOffset ? addDaysIso(params.work_date, 1) : params.work_date,
              start_time: parts[i].start,
              end_time: parts[i].end,
              notes: '',
              field_values: byPart[i],
              no_quantity: noQ,
            },
            profile.id,
            buildMeta(nameOf(id), activity, byPart[i], projects.find((p) => p.id === projectId)?.name ?? 'Projeto', noQ)
          );
          doneParts.current[id] = i + 1;
        }
      } catch (e: any) {
        failed.push({ id, message: e?.message ?? 'erro' });
      }
    }
    setSaving(false);
    if (failed.length === 0) {
      goBack();
      return;
    }
    setRemaining(failed.map((f) => f.id));
    showMessage(
      'Alguns não foram salvos',
      failed.map((f) => `${nameOf(f.id)}: ${f.message}`).join('\n') + '\n\nOs demais já foram salvos.'
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Lançar para {remaining.length} funcionário(s)</Text>
        <Text style={styles.hint}>A atividade e o horário valem para todos. Ajuste os dados de cada um abaixo.</Text>

        <Select
          label="Projeto"
          placeholder={projects.length === 0 && !loadingProj ? 'Nenhum projeto cadastrado' : 'Selecionar projeto...'}
          options={projects.map((p) => ({ label: p.name, value: p.id }))}
          value={projectId}
          onChange={(v) => { setProjectId(v); setErrors((e) => ({ ...e, project: '' })); }}
          error={errors.project}
          required
        />

        <ActivitySelect
          activities={activities}
          reload={reloadAct}
          value={activityId}
          onChange={(v) => { setActivityId(v); setValues({}); setNoQty({}); setErrors((e) => ({ ...e, activity: '' })); }}
          error={errors.activity}
          required
        />

        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <TimePicker label="Início" value={start} onChange={(v) => { setStart(v); setErrors((e) => ({ ...e, time: '' })); }} required />
          </View>
          <View style={{ flex: 1 }}>
            <TimePicker label="Término" value={end} onChange={(v) => { setEnd(v); setErrors((e) => ({ ...e, time: '' })); }} error={errors.time} />
          </View>
        </View>
        {!end && (
          <Text style={{ fontSize: 12, color: Colors.textSecondary, lineHeight: 17 }}>
            Sem término: ficam "em andamento" e você conclui depois (término e quantidade de cada um).
          </Text>
        )}
        {crossesMidnight(start, end) && (
          <Text style={{ fontSize: 12, color: Colors.textSecondary, lineHeight: 17 }}>
            Passa da meia-noite: o app cria dois lançamentos ({start}–24:00 neste dia e 00:00–{end} no dia seguinte). As quantidades numéricas são divididas pelo tempo de cada dia.
          </Text>
        )}

        {activity && fields.length > 0 && (
          <View style={{ gap: 10 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.section}>Dados de cada funcionário</Text>
              {remaining.length > 1 && (
                <Text style={styles.link} onPress={copyFirstToAll}>Copiar o 1º para todos</Text>
              )}
            </View>
            {remaining.map((id) => (
              <Card key={id} style={{ gap: 12 }}>
                <Text style={styles.empName}>{nameOf(id)}</Text>
                <DynamicFields
                  afterFieldId={qtyField?.id}
                  extra={qtyField ? (
<NoQuantityRow
                    checked={isNoQty(id)}
                    onToggle={() => {
                      setNoQty((all) => ({ ...all, [id]: !all[id] }));
                      setValue(id, qtyField.id, '');
                    }}
                  />
                  ) : undefined}
                  fields={relaxQuantity(visibleFields(fields, isNoQty(id)))}
                  values={values[id] ?? {}}
                  onChange={(fid, v) => setValue(id, fid, v)}
                  errors={Object.fromEntries(fields.map((f) => [f.id, errors[`${id}:${f.id}`] ?? '']))}
                />
              </Card>
            ))}
          </View>
        )}

        {activity && fields.length === 0 && (
          <Text style={styles.hint}>Esta atividade não tem campos extras.</Text>
        )}

        <View style={styles.names}>
          {remaining.map((id) => (
            <Text key={id} style={styles.nameChip}>{nameOf(id)}</Text>
          ))}
        </View>

        {locked && <Text style={styles.hint}>{LOCKED_MESSAGE}</Text>}
        <Button title={`Salvar para ${remaining.length}`} onPress={handleSave} loading={saving} disabled={locked} fullWidth size="lg" />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text },
  hint: { fontSize: 13, color: Colors.textSecondary },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  section: { fontSize: 13, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase' },
  link: { color: Colors.primaryDark, fontWeight: '700', fontSize: 13 },
  empName: { fontSize: 15, fontWeight: '700', color: Colors.text },
  names: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  nameChip: {
    fontSize: 12, color: Colors.gray600, backgroundColor: Colors.gray100, paddingHorizontal: 8,
    paddingVertical: 4, borderRadius: 6, overflow: 'hidden',
  },
});
