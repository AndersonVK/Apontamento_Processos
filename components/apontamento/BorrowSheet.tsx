import React, { useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import { Sheet } from '../ui/Sheet';
import { Select } from '../ui/Select';
import { Button } from '../ui/Button';
import { TimePicker } from '../ui/TimePicker';
import { durationMinutes } from '../../lib/date';
import { Colors } from '../../constants/colors';

export interface BorrowOption {
  id: string;
  name: string;
  teamName: string | null;
}

interface Props {
  visible: boolean;
  teamName: string;
  options: BorrowOption[]; // funcionários que ainda não estão na chamada
  defaultStart: string;
  defaultEnd: string;
  onClose: () => void;
  onSave: (employeeId: string, start: string, end: string) => void;
}

/** Pegar emprestado: traz um funcionário de outra equipe para a chamada, em um horário. */
export function BorrowSheet({ visible, teamName, options, defaultStart, defaultEnd, onClose, onSave }: Props) {
  const [emp, setEmp] = useState('');
  const [start, setStart] = useState(defaultStart);
  const [end, setEnd] = useState(defaultEnd);
  const [errors, setErrors] = useState<{ emp?: string; time?: string }>({});

  useEffect(() => {
    if (visible) {
      setEmp('');
      setStart(defaultStart);
      setEnd(defaultEnd);
      setErrors({});
    }
  }, [visible, defaultStart, defaultEnd]);

  function save() {
    const errs: typeof errors = {};
    if (!emp) errs.emp = 'Escolha o funcionário';
    if (!start || !end || durationMinutes(start, end) === null) errs.time = 'O término deve ser depois do início';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    onSave(emp, start, end);
  }

  return (
    <Sheet visible={visible} title="Pegar emprestado" onClose={onClose}>
      <Text style={{ fontSize: 13, color: Colors.textSecondary }}>
        O funcionário entra na chamada de {teamName} só neste horário. A equipe de origem fica com o restante do dia.
      </Text>
      <Select
        label="Funcionário"
        placeholder="Selecionar funcionário..."
        options={options.map((o) => ({ label: o.teamName ? `${o.name} · ${o.teamName}` : `${o.name} · sem equipe`, value: o.id }))}
        value={emp}
        onChange={(v) => { setEmp(v); setErrors({}); }}
        error={errors.emp}
        required
      />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <TimePicker label="Início" value={start} onChange={(v) => { setStart(v); setErrors({}); }} />
        </View>
        <View style={{ flex: 1 }}>
          <TimePicker label="Término" value={end} onChange={(v) => { setEnd(v); setErrors({}); }} error={errors.time} />
        </View>
      </View>
      <Button title="Pegar emprestado" onPress={save} fullWidth size="lg" />
    </Sheet>
  );
}
