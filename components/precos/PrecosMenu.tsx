import React, { useState } from 'react';
import { View, Text, Pressable, Modal, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/colors';

export type PrecosPage = 'dia' | 'referencias' | 'simulador';

const ITEMS: { key: PrecosPage; label: string; icon: keyof typeof Ionicons.glyphMap; path: string }[] = [
  { key: 'dia', label: 'Preços do dia', icon: 'cash-outline', path: '/precos' },
  { key: 'referencias', label: 'Referências', icon: 'pricetag-outline', path: '/precos/referencias' },
  { key: 'simulador', label: 'Simulador de preço', icon: 'calculator-outline', path: '/precos/simulador' },
];

/** Menu sanduíche das telas de preços: aqui entram as próximas telas da área. */
export function PrecosMenu({ current }: { current: PrecosPage }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  function go(item: (typeof ITEMS)[number]) {
    setOpen(false);
    if (item.key === current) return;
    // da tela do dia empilha (o voltar leva de volta); entre as outras troca de lugar
    if (current === 'dia') router.push(item.path as any);
    else router.replace(item.path as any);
  }

  return (
    <>
      <Pressable style={styles.btn} onPress={() => setOpen(true)} accessibilityLabel="Menu de preços" hitSlop={8}>
        <Ionicons name="menu" size={24} color={Colors.gray700} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.root}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={styles.menu}>
            <Text style={styles.title}>Preços</Text>
            {ITEMS.map((it) => (
              <Pressable key={it.key} style={[styles.item, it.key === current && styles.itemOn]} onPress={() => go(it)}>
                <Ionicons name={it.icon} size={18} color={it.key === current ? Colors.primaryDark : Colors.gray600} />
                <Text style={[styles.itemText, it.key === current && { color: Colors.primaryDark, fontWeight: '700' }]}>{it.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  btn: { padding: 6, borderRadius: 10, backgroundColor: Colors.gray100 },
  root: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'flex-end', paddingTop: 70, paddingRight: 12 },
  menu: { backgroundColor: Colors.white, borderRadius: 14, paddingVertical: 8, minWidth: 230, borderWidth: 1, borderColor: Colors.border },
  title: { fontSize: 11, fontWeight: '700', color: Colors.gray500, textTransform: 'uppercase', paddingHorizontal: 14, paddingVertical: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  itemOn: { backgroundColor: Colors.primaryLight },
  itemText: { fontSize: 14, color: Colors.text },
});
