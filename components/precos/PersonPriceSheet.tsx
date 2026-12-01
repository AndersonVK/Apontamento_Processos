import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { Sheet } from '../ui/Sheet';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { parsePrice, priceToText, formatPrice } from '../../lib/pricing';
import { sanitizeNumberInput } from '../../lib/numbers';
import { Colors } from '../../constants/colors';

interface Props {
  visible: boolean;
  personName: string;
  groupName: string;
  groupPrice: number | null;
  currentPrice: number | null;
  isException: boolean;
  onClose: () => void;
  onSave: (value: number) => void;
  onReset: () => void;
}

/** Preço só desta pessoa neste grupo (exceção ao preço do dia). */
export function PersonPriceSheet({ visible, personName, groupName, groupPrice, currentPrice, isException, onClose, onSave, onReset }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setText(priceToText(currentPrice));
      setError('');
    }
  }, [visible, currentPrice]);

  function save() {
    const v = parsePrice(text);
    if (v === null) { setError('Informe o valor'); return; }
    onSave(v);
  }

  return (
    <Sheet visible={visible} title={`Preço de ${personName}`} onClose={onClose}>
      <Text style={{ fontSize: 13, color: Colors.textSecondary }}>
        {groupName}. Preço do grupo: {formatPrice(groupPrice)}. Este valor vale só para {personName}.
      </Text>
      <Input
        label="Preço desta pessoa (R$)"
        value={text}
        onChangeText={(t) => { setText(sanitizeNumberInput(t).replace('.', ',')); setError(''); }}
        keyboardType="decimal-pad"
        inputMode="decimal"
        error={error}
      />
      <Button title="Salvar preço da pessoa" onPress={save} fullWidth size="lg" />
      {isException && <Button title="Voltar ao preço do grupo" onPress={onReset} variant="secondary" fullWidth />}
    </Sheet>
  );
}
