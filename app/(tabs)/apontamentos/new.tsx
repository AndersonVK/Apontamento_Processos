import { useGoBack } from '../../../lib/nav';
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../../../lib/supabase';
import { cacheGet } from '../../../lib/cache';
import { submitApontamento, buildMeta, lastProjectKey } from '../../../lib/apontamentoService';
import { toMin } from '../../../lib/coverage';
import { finalizeFieldValues } from '../../../lib/numbers';
import { localDateIso, shortTime, addDaysIso } from '../../../lib/date';
import { crossesMidnight, splitAcrossMidnight, splitFieldValues, totalMinutes } from '../../../lib/midnight';
import { useAuth } from '../../../contexts/AuthContext';
import { useEmployees } from '../../../hooks/useEmployees';
import { useActivities } from '../../../hooks/useActivities';
import { useSuggestedActivities } from '../../../hooks/useSuggestedActivities';
import { useProjects } from '../../../hooks/useProjects';
import { useDayLocked, LOCKED_MESSAGE } from '../../../hooks/useDayLocked';
import { Activity, ApontamentoFormData } from '../../../types';
import { Button } from '../../../components/ui/Button';
import { Select } from '../../../components/ui/Select';
import { Input } from '../../../components/ui/Input';
import { TimePicker } from '../../../components/ui/TimePicker';
import { DynamicFields } from '../../../components/apontamento/DynamicFields';
import { ActivitySelect } from '../../../components/apontamento/ActivitySelect';
import { NoQuantityRow } from '../../../components/apontamento/NoQuantityRow';
import { quantityFieldOf, visibleFields, dropQuantityValue, relaxQuantity } from '../../../lib/payBasis';
import { Colors } from '../../../constants/colors';
import { showMessage, confirmAction } from '../../../lib/dialog';

function todayIso() {
  return localDateIso();
}

export default function NewApontamentoScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const params = useLocalSearchParams<{
    employee_id?: string;
    employee_name?: string;
    work_date?: string;
    start_time?: string;
    end_time?: string;
    activity_id?: string;
    project_id?: string;
  }>();
  const { profile } = useAuth();
  const { employees, loading: loadingEmp } = useEmployees(false);
  const { activities, loading: loadingAct, reload: reloadAct } = useActivities();
  const { projects, loading: loadingProj } = useProjects();

  const [form, setForm] = useState<ApontamentoFormData>({
    employee_id: params.employee_id ?? '',
    activity_id: params.activity_id ?? '',
    project_id: params.project_id ?? '',
    work_date: params.work_date ?? todayIso(),
    start_time: params.start_time ?? '07:00',
    end_time: params.end_time ?? '',
    notes: '',
    field_values: {},
  });

  const suggestedIds = useSuggestedActivities(form.employee_id, form.project_id, form.work_date);

  const [errors, setErrors] = useState<Partial<Record<keyof ApontamentoFormData | string, string>>>({});
  const [saving, setSaving] = useState(false);
  const [addAnother, setAddAnother] = useState(false);
  const [noQty, setNoQty] = useState(false);

  // projeto: começa no último usado (se ainda existe e está ativo), a menos que a chamada do dia já tenha indicado um
  const triedLastProject = useRef(false);
  useEffect(() => {
    if (triedLastProject.current || loadingProj || !profile) return;
    triedLastProject.current = true;
    if (params.project_id) return;
    cacheGet<string>(lastProjectKey(profile.id)).then((id) => {
      if (id && projects.some((p) => p.id === id)) setForm((f) => (f.project_id ? f : { ...f, project_id: id }));
    });
  }, [loadingProj, profile?.id, projects]);

  // só vale o projeto se ainda existe e está ativo (pode ter sido desativado)
  useEffect(() => {
    if (!loadingProj && form.project_id && !projects.some((p) => p.id === form.project_id)) {
      setForm((f) => ({ ...f, project_id: '' }));
    }
  }, [loadingProj, projects]);

  const selectedActivity = activities.find((a) => a.id === form.activity_id);
  const hasQtyField = !!quantityFieldOf(selectedActivity?.fields);
  const noQuantity = noQty && hasQtyField;
  const shownFields = relaxQuantity(visibleFields(selectedActivity?.fields, noQuantity));
  const locked = useDayLocked(form.work_date);

  function setField(key: keyof ApontamentoFormData, value: any) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  }

  function setDynamicField(fieldId: string, value: string) {
    setForm((f) => ({
      ...f,
      field_values: { ...f.field_values, [fieldId]: value },
    }));
    setErrors((e) => ({ ...e, [fieldId]: '' }));
  }

  function validate(): boolean {
    const errs: typeof errors = {};
    if (!form.employee_id) errs.employee_id = 'Selecione um funcionário';
    if (!form.project_id) errs.project_id = 'Selecione um projeto';
    if (!form.activity_id) errs.activity_id = 'Selecione uma atividade';
    if (!form.start_time) errs.start_time = 'Informe o horário de início';
    // término em branco = em andamento (conclui depois)
    if (form.start_time && form.end_time && totalMinutes(form.start_time, form.end_time) === null) {
      errs.end_time = 'O término deve ser diferente do início';
    }

    const fields = shownFields;
    for (const f of fields) {
      if (f.required && !finalizeFieldValues(fields, form.field_values)[f.id]) {
        errs[f.id] = 'Campo obrigatório';
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  /** Avisa de sobreposição de horário e de falta registrada. true = pode salvar. */
  async function confirmConflicts(date: string, start: string, end: string): Promise<boolean> {
    // sem internet não há o que consultar; com internet ruim, não deixa o líder esperando
    const net = await NetInfo.fetch();
    if (net.isConnected === false) return true;
    try {
      const [ap, idle, abs] = await Promise.race([
        Promise.all([
        supabase.from('apontamentos').select('start_time, end_time').eq('employee_id', form.employee_id).eq('work_date', date),
        supabase.from('idle_blocks').select('start_time, end_time').eq('employee_id', form.employee_id).eq('work_date', date),
        supabase.from('absences').select('reason_type').eq('employee_id', form.employee_id).eq('work_date', date),
        ]),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
      ]);
      const s0 = toMin(start);
      const e0 = toMin(end);
      const existing = [...((ap.data as any[]) ?? []), ...((idle.error ? [] : (idle.data as any[])) ?? [])];
      const clash = existing.find((x) => {
        const xs = toMin(x.start_time);
        const xe = toMin(x.end_time);
        return xs !== null && xe !== null && s0 !== null && e0 !== null && xs < e0 && xe > s0;
      });
      if (clash) {
        const ok = await confirmAction(
          'Horário sobreposto',
          `Este funcionário já tem ${shortTime(clash.start_time)}–${shortTime(clash.end_time)} apontado neste dia. Salvar mesmo assim?`,
          'Salvar mesmo assim'
        );
        if (!ok) return false;
      }
      if (!abs.error && ((abs.data as any[]) ?? []).length > 0) {
        const ok = await confirmAction(
          'Funcionário com falta',
          'Este funcionário está com falta registrada neste dia. Lançar mesmo assim?',
          'Lançar mesmo assim'
        );
        if (!ok) return false;
      }
    } catch {
      // sem internet: segue sem a checagem
    }
    return true;
  }

  async function handleSave() {
    if (!validate() || !profile) return;
    setSaving(true);
    try {
      const fields = shownFields;
      const finalValues = dropQuantityValue(selectedActivity?.fields, finalizeFieldValues(fields, form.field_values), noQuantity);
      const empName = employees.find((e) => e.id === form.employee_id)?.name ?? 'Funcionário';
      const projName = projects.find((p) => p.id === form.project_id)?.name ?? 'Projeto';
      // passou da meia-noite: dois lançamentos, um em cada dia de calendário
      const parts = splitAcrossMidnight(form.start_time, form.end_time);
      if (parts.length === 0) throw new Error('Confira os horários.');
      const valuesByPart = splitFieldValues(fields ?? [], finalValues, parts);
      // caso comum (um só lançamento): o servidor confere conflitos na mesma ida da gravação
      const single = parts.length === 1;
      if (!single) {
        for (const part of parts) {
          const d = part.dayOffset ? addDaysIso(form.work_date, 1) : form.work_date;
          if (!(await confirmConflicts(d, part.start, part.end))) return;
        }
      }
      const askConflict = async (c: { overlap?: { start: string; end: string }; absence: boolean }) => {
        if (c.overlap) {
          const ok = await confirmAction(
            'Horário sobreposto',
            `Este funcionário já tem ${shortTime(c.overlap.start)}–${shortTime(c.overlap.end)} apontado neste dia. Salvar mesmo assim?`,
            'Salvar mesmo assim'
          );
          if (!ok) return false;
        }
        if (c.absence) {
          const ok = await confirmAction(
            'Funcionário com falta',
            'Este funcionário está com falta registrada neste dia. Lançar mesmo assim?',
            'Lançar mesmo assim'
          );
          if (!ok) return false;
        }
        return true;
      };
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const vals = valuesByPart[i];
        const res = await submitApontamento(
          {
            ...form,
            work_date: part.dayOffset ? addDaysIso(form.work_date, 1) : form.work_date,
            start_time: part.start,
            end_time: part.end,
            field_values: vals,
            no_quantity: noQuantity,
          },
          profile.id,
          buildMeta(empName, selectedActivity, vals, projName, noQuantity),
          single ? askConflict : undefined
        );
        if (res === 'cancelled') return;
      }

      if (addAnother) {
        setForm((f) => ({ ...f, employee_id: '', notes: '', field_values: {} }));
        setNoQty(false);
      } else {
        goBack();
      }
    } catch (err: any) {
      showMessage('Erro', err.message ?? 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  }

  const myTeam = profile?.team_id ?? null;
  const employeeOptions = [...employees]
    .filter((e) => !e.no_tracking || e.id === form.employee_id)
    .sort(
      (a, b) =>
        Number(b.team_id === myTeam && !!myTeam) - Number(a.team_id === myTeam && !!myTeam) ||
        a.name.localeCompare(b.name)
    )
    .map((e) => {
      const mine = !!myTeam && e.team_id === myTeam;
      const label = mine ? e.name : `${e.name} · ${e.team?.name ?? 'sem equipe'}`;
      return { label, value: e.id };
    });
  // lista ainda carregando (ou funcionário fora dela): mostra o nome que veio da chamada do dia
  if (form.employee_id && params.employee_name && !employeeOptions.some((o) => o.value === form.employee_id)) {
    employeeOptions.unshift({ label: params.employee_name, value: form.employee_id });
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Select
          label="Funcionário"
          placeholder="Selecionar funcionário..."
          options={employeeOptions}
          value={form.employee_id}
          onChange={(v) => setField('employee_id', v)}
          error={errors.employee_id}
          required
          disabled={!!params.employee_id}
        />

        <Select
          label="Projeto"
          placeholder={projects.length === 0 && !loadingProj ? 'Nenhum projeto cadastrado' : 'Selecionar projeto...'}
          options={projects.map((p) => ({ label: p.name, value: p.id }))}
          value={form.project_id}
          onChange={(v) => setField('project_id', v)}
          error={errors.project_id}
          required
        />
        {projects.length === 0 && !loadingProj && (
          <Text style={styles.noProjects}>
            Cadastre um projeto em Configurações → Projetos (ou peça a um gerente) para poder apontar.
          </Text>
        )}

        <ActivitySelect
          suggestedIds={suggestedIds}
          activities={activities}
          reload={reloadAct}
          value={form.activity_id}
          onChange={(v) => {
            setField('activity_id', v);
            setNoQty(false);
            setForm((f) => ({ ...f, field_values: {} }));
          }}
          error={errors.activity_id}
          required
        />

        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <TimePicker
              label="Início"
              value={form.start_time}
              onChange={(v) => setField('start_time', v)}
              error={errors.start_time}
              required
            />
          </View>
          <View style={{ flex: 1 }}>
            <TimePicker
              label="Término"
              value={form.end_time}
              onChange={(v) => setField('end_time', v)}
              error={errors.end_time}
            />
          </View>
        </View>
        {!form.end_time && (
          <Text style={{ fontSize: 12, color: Colors.textSecondary, lineHeight: 17 }}>
            Sem término: fica "em andamento" e você conclui depois (término e quantidade).
          </Text>
        )}
        {crossesMidnight(form.start_time, form.end_time) && (
          <Text style={{ fontSize: 12, color: Colors.textSecondary, lineHeight: 17 }}>
            Passa da meia-noite: o app cria dois lançamentos ({form.start_time}–24:00 neste dia e 00:00–{form.end_time} no dia seguinte). Quantidades numéricas são divididas pelo tempo de cada dia.
          </Text>
        )}

        {selectedActivity?.fields && selectedActivity.fields.length > 0 && (
          <View style={styles.dynamicSection}>
            <Text style={styles.sectionLabel}>Dados da atividade</Text>
            <DynamicFields
              afterFieldId={quantityFieldOf(selectedActivity?.fields)?.id}
              extra={hasQtyField ? (
<NoQuantityRow
                checked={noQuantity}
                onToggle={() => {
                  setNoQty((v) => !v);
                  const q = quantityFieldOf(selectedActivity.fields);
                  if (q) setForm((f) => ({ ...f, field_values: { ...f.field_values, [q.id]: '' } }));
                  if (q) setErrors((e) => ({ ...e, [q.id]: '' }));
                }}
              />
              ) : undefined}
              fields={shownFields}
              values={form.field_values}
              onChange={setDynamicField}
              errors={
                Object.fromEntries(
                  Object.entries(errors).filter(([k]) =>
                    shownFields.some((f) => f.id === k)
                  )
                ) as Record<string, string>
              }
            />
          </View>
        )}

        <Input
          label="Observações"
          value={form.notes}
          onChangeText={(v) => setField('notes', v)}
          placeholder="Opcional..."
          multiline
          numberOfLines={3}
        />

        <View style={styles.actions}>
          {locked && <Text style={styles.noProjects}>{LOCKED_MESSAGE}</Text>}
          <Button
            title={addAnother ? 'Salvar e adicionar outro' : 'Salvar'}
            onPress={handleSave}
            loading={saving}
            disabled={locked}
            fullWidth
            size="lg"
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  noProjects: { fontSize: 12, color: Colors.danger, marginTop: -8 },
  screenTitle: { fontSize: 22, fontWeight: '700', color: Colors.text, marginBottom: 4 },
  row: { flexDirection: 'row', gap: 12 },
  dynamicSection: {
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    paddingTop: 12,
    gap: 16,
  },
  sectionLabel: { fontSize: 13, fontWeight: '600', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 },
  actions: { gap: 8, marginTop: 8 },
});
