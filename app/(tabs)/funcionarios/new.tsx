import { useGoBack } from '../../../lib/nav';
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../../lib/supabase';
import { Team } from '../../../types';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Button } from '../../../components/ui/Button';
import { CheckRow } from '../../../components/ui/Sheet';
import { ScheduleFields, ScheduleValue, validateSchedule } from '../../../components/apontamento/ScheduleFields';
import { shortTime } from '../../../lib/date';
import { Colors } from '../../../constants/colors';
import { formatCpf, onlyDigits, cpfError } from '../../../lib/cpf';
import { notifyEmployeesChanged } from '../../../lib/events';
import { showMessage, confirmAction } from '../../../lib/dialog';
import { EffectiveDateField } from '../../../components/apontamento/EffectiveDateField';
import { useChangeMinDate } from '../../../hooks/useChangeMinDate';
import { localDateIso } from '../../../lib/date';

export default function NewFuncionarioScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const [name, setName] = useState('');
  const [registration, setRegistration] = useState('');
  const [cpf, setCpf] = useState('');
  const [teamId, setTeamId] = useState('');
  const [startDate, setStartDate] = useState('');
  const minDate = useChangeMinDate([teamId || null]);
  const [custom, setCustom] = useState(false);
  const [noTracking, setNoTracking] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleValue>({ start: '07:00', end: '17:00', breakStart: '12:00', breakEnd: '13:00' });
  const [scheduleError, setScheduleError] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    supabase.from('teams').select('*').order('name').then(({ data }) => {
      setTeams(data ?? []);
    });
  }, []);

  async function handleSave() {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Nome obrigatório';
    if (!startDate) errs.start = 'Informe a data de início';
    else if (teamId && minDate && startDate < minDate) {
      errs.start = `Os dias até ${minDate.split('-').reverse().slice(0, 2).join('/')} desta equipe já estão fechados (ou o de hoje). Escolha uma data posterior ou reabra o dia.`;
    }
    const ce = cpfError(cpf);
    if (ce) errs.cpf = ce;
    if (Object.keys(errs).length) { setErrors(errs); return; }

    const schedErr = custom ? validateSchedule(schedule) : '';
    setScheduleError(schedErr);
    if (schedErr) return;

    setSaving(true);
    const { error } = await supabase.from('employees').insert({
      name: name.trim(),
      start_date: startDate,
      registration: registration.trim() || null,
      team_id: teamId || null,
      ...(noTracking ? { no_tracking: true } : {}),
      ...(onlyDigits(cpf) ? { cpf: onlyDigits(cpf) } : {}),
      // só envia a jornada quando é personalizada (não depende das colunas novas no caso comum)
      ...(custom
        ? {
            custom_schedule: true,
            shift_start: schedule.start,
            shift_end: schedule.end,
            break_start: schedule.breakStart || null,
            break_end: schedule.breakEnd || null,
          }
        : {}),
    });
    if (error) {
      showMessage('Erro', error.code === '23505' ? 'Já existe um funcionário com este CPF.' : error.code === '23502' ? 'Informe a data de início.' : error.message);
    } else {
      notifyEmployeesChanged();
      goBack();
    }
    setSaving(false);
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Novo Funcionário</Text>

        <Input
          label="Nome completo"
          value={name}
          onChangeText={setName}
          placeholder="Ex: João da Silva"
          error={errors.name}
          required
        />
        <Input
          label="Matrícula"
          value={registration}
          onChangeText={setRegistration}
          placeholder="Opcional"
          keyboardType="numeric"
        />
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
          placeholder="Selecionar equipe..."
          options={teams.map((t) => ({ label: t.name, value: t.id }))}
          value={teamId}
          onChange={setTeamId}
        />

        <EffectiveDateField
          label="Data de início *"
          value={startDate}
          onChange={(v) => { setStartDate(v); setErrors((e) => ({ ...e, start: '' })); }}
          minDate={teamId && minDate && minDate <= localDateIso() ? minDate : undefined}
          error={errors.start}
          hint="A partir desta data o funcionário entra na chamada da equipe. Se for uma data passada, os dias até hoje ficam com apontamentos a fazer."
        />

        <CheckRow
          label="Não participa do apontamento"
          checked={noTracking}
          onPress={() => setNoTracking((v) => !v)}
        />
        {noTracking && (
          <Text style={{ fontSize: 12, color: Colors.gray500 }}>Fica só no cadastro: não aparece na chamada do dia nem nos apontamentos.</Text>
        )}

        <CheckRow
          label="Horário diferente do da equipe"
          checked={custom}
          onPress={() => { setCustom((v) => !v); setScheduleError(''); }}
        />
        {custom && (
          <ScheduleFields value={schedule} onChange={(v) => { setSchedule(v); setScheduleError(''); }} error={scheduleError} />
        )}

        <Button
          title="Cadastrar"
          onPress={handleSave}
          loading={saving}
          fullWidth
          size="lg"
          style={{ marginTop: 8 }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text, marginBottom: 4 },
});
