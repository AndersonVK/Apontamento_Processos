import React from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useGoBack } from '../../lib/nav';
import { Colors } from '../../constants/colors';

/** Seta de voltar do cabeçalho: sempre aparece e sempre leva a algum lugar. */
export function BackButton() {
  const goBack = useGoBack();
  return (
    <Pressable onPress={goBack} style={styles.btn} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={10}>
      <Ionicons name="chevron-back" size={24} color={Colors.primary} />
      <Text style={styles.txt}>Voltar</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', paddingRight: 12, paddingVertical: 6, marginLeft: -4 },
  txt: { color: Colors.primary, fontSize: 16, fontWeight: '600' },
});
