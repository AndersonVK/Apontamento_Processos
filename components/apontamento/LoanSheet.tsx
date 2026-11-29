import React, { useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import { Sheet, RadioRow } from '../ui/Sheet';
import { Button } from '../ui/Button';
import { TimePicker } from '../ui/TimePicker';
import { durationMinutes } from '../../lib/date';
import { Colors } from '../../constants/colors';

interface Props {
  visible: boolean;
  employeeName: string;
  teams: { id: string; name: string }[]; // equipes que podem receber (sem a do funcionário)
  defaultStart: string;
  defaultEnd: string;
  onClose: () => void;
  onSave: (toTeamId: string, start: string, end: string) => void;
}

/** Empresta o funcionário a outra equipe em um horário. A equipe que recebe passa a cobrar esse horário. */
export function LoanSheet({ visible, employeeName, teams, defaultStart, defaultEnd, onClose, onSave }: Props) {
  const [team, setTeam] = useState('');
  const [start, setStart] = useState(defaultStart);
  const [end, setEnd] = useState(defaultEnd);
  const [errors, setErrors] = useState<{ team?: string; time?: string }>({});

  useEffect(() => {
    if (visible) {
      setTeam(teams.length === 1 ? teams[0].id : '');
      setStart(defaultStart);
      setEnd(defaultEnd);
      setErrors({});
    }
  }, [visible, defaultStart, defaultEnd]);

  function save() {
    const errs: typeof errors = {};
    if (!team) errs.team = 'Escolha a equipe';
    if (!start || !end || durationMinutes(start, end) === null) errs.time = 'O término deve ser depois do início';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    onSave(team, start, end);
  }

  return (
    <Sheet visible={visible} title={`Emprestar: ${employeeName}`} onClose={onClose}>
      <Text style={{ fontSize: 13, color: Colors.textSecondary }}>
        Emprestar para qual equipe? Esse horário passa a ser cobrado na chamada dela.
      </Text>
      {teams.map((t) => (
        <RadioRow key={t.id} label={t.name} selected={team === t.id} onPress={() => { setTeam(t.id); setErrors({}); }} />
      ))}
      {errors.team ? <Text style={{ color: Colors.danger, fontSize: 12 }}>{errors.team}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <TimePicker label="Início" value={start} onChange={(v) => { setStart(v); setErrors({}); }} />
        </View>
        <View style={{ flex: 1 }}>
          <TimePicker label="Término" value={end} onChange={(v) => { setEnd(v); setErrors({}); }} error={errors.time} />
        </View>
      </View>
      <Button title="Emprestar" onPress={save} fullWidth size="lg" />
    </Sheet>
  );
}
