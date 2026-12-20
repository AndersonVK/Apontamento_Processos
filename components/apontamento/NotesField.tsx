import React, { useState } from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Input } from '../ui/Input';
import { Colors } from '../../constants/colors';

interface Props {
  value: string;
  onChange: (v: string) => void;
}

/** Observações: uma linha discreta enquanto vazia; ao tocar (ou se já tem texto) abre uma caixa confortável. */
export function NotesField({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);

  if (!open && !value) {
    return (
      <Pressable style={styles.row} onPress={() => setOpen(true)} accessibilityRole="button">
        <Ionicons name="add-circle-outline" size={18} color={Colors.primary} />
        <Text style={styles.text}>Adicionar observação</Text>
      </Pressable>
    );
  }
  return (
    <Input
      label="Observações"
      value={value}
      onChangeText={onChange}
      placeholder="Opcional..."
      multiline
      numberOfLines={4}
      autoFocus={open && !value}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  text: { fontSize: 14, fontWeight: '600', color: Colors.primary },
});
