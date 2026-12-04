import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { formatHM, parseHM } from '../../lib/simulation';
import { Colors } from '../../constants/colors';

/** Campo de horas no formato h:mm (8:30). Guarda decimal por trás; mostra sempre horas normais. */
export function HoursParam({ label, value, onChange, allowZero = false }: {
  label: string; value: number; onChange: (decimal: number) => void; allowZero?: boolean;
}) {
  const [text, setText] = useState(formatHM(value));
  const [error, setError] = useState(false);
  useEffect(() => { setText(formatHM(value)); setError(false); }, [value]);

  function typing(t: string) {
    const clean = t.replace(/[^0-9:]/g, '');
    setText(clean);
    const v = parseHM(clean);
    if (v !== null && (allowZero || v > 0)) { setError(false); onChange(v); }
  }
  function blur() {
    const v = parseHM(text);
    if (v === null || (!allowZero && v <= 0)) { setError(true); setText(formatHM(value)); }
    else { setError(false); setText(formatHM(v)); }
  }
  return (
    <View style={styles.param}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.input, error && { borderColor: Colors.danger }]}
        value={text}
        onChangeText={typing}
        onBlur={blur}
        placeholder="8:30"
        placeholderTextColor={Colors.gray400}
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        accessibilityLabel={label}
      />
      {error ? <Text style={styles.err}>Use horas e minutos, ex.: 8:30</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  param: { width: '48%', gap: 3 },
  label: { fontSize: 11, color: Colors.gray600, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, color: Colors.text, minWidth: 0, width: '100%' as any, backgroundColor: Colors.white },
  err: { fontSize: 10, color: Colors.danger, fontWeight: '600' },
});
