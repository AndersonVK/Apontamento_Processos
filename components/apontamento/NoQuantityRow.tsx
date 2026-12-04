import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CheckRow } from '../ui/Sheet';
import { Colors } from '../../constants/colors';

interface Props {
  checked: boolean;
  onToggle: () => void;
}

/** "Sem quantidade, pagar por hora": escolha explícita quando o líder não tem o número. */
export function NoQuantityRow({ checked, onToggle }: Props) {
  return (
    <View style={styles.box}>
      <CheckRow label="Sem quantidade: pagar por hora" checked={checked} onPress={onToggle} />
      {checked ? (
        <Text style={styles.hint}>
          Este lançamento será pago pelas horas trabalhadas. Se achar a quantidade depois, edite o lançamento e preencha.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 4 },
  hint: { fontSize: 12, color: Colors.textSecondary, lineHeight: 17 },
});
