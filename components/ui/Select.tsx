import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  FlatList,
  TextInput,
  StyleSheet,
  ViewStyle,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/colors';

export interface SelectOption {
  label: string;
  value: string;
}

interface SelectProps {
  label?: string;
  placeholder?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
  containerStyle?: ViewStyle;
  required?: boolean;
  disabled?: boolean;
  /** Atalho opcional logo abaixo da busca (ex.: "+ Nova atividade"); recebe o texto digitado. */
  createLabel?: string;
  onCreate?: (query: string) => void;
  /** Valores sugeridos, mostrados no topo (antes de uma linha fina e da lista completa). */
  pinned?: string[];
}

export function Select({
  label,
  placeholder = 'Selecionar...',
  options,
  value,
  onChange,
  error,
  containerStyle,
  required,
  disabled,
  createLabel,
  onCreate,
  pinned,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchable = options.length > 8;
  const shown = query.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase()))
    : options;
  // na web (iPhone) o teclado cobre a parte de baixo sem redimensionar a tela:
  // com busca, a janela fica no topo e a lista nunca some atrás do teclado
  const topMode = Platform.OS === 'web' && searchable;
  // altura realmente visível (descontando o teclado): a janela ocupa tudo o que cabe acima dele
  const [visibleH, setVisibleH] = useState<number | null>(null);
  useEffect(() => {
    if (!topMode || !open) return;
    const vv: any = typeof window !== 'undefined' ? (window as any).visualViewport : null;
    if (!vv) return;
    const update = () => setVisibleH(Math.floor(vv.height));
    update();
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, [topMode, open]);
  const selected = options.find((o) => o.value === value);

  const pinnedOptions = !query.trim() && pinned?.length
    ? pinned.map((v) => options.find((o) => o.value === v)).filter((o): o is SelectOption => !!o)
    : [];

  const renderOption = (item: SelectOption, key?: string) => (
                <TouchableOpacity
                  key={key}
                  style={[
                    styles.option,
                    item.value === value && styles.optionSelected,
                  ]}
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                >
                  <Text
                    style={[
                      styles.optionText,
                      item.value === value && styles.optionTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>
                  {item.value === value && (
                    <Ionicons name="checkmark" size={18} color={Colors.primary} />
                  )}
                </TouchableOpacity>
  );

  return (
    <View style={[styles.container, containerStyle]}>
      {label && (
        <Text style={styles.label}>
          {label}
          {required && <Text style={styles.required}> *</Text>}
        </Text>
      )}
      <TouchableOpacity
        style={[styles.trigger, error && styles.triggerError, disabled && { opacity: 0.85 }]}
        disabled={disabled}
        onPress={() => { setQuery(''); setOpen(true); }}
        activeOpacity={0.7}
      >
        <Text style={[styles.triggerText, !selected && styles.placeholder]}>
          {selected?.label ?? placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={Colors.gray400} />
      </TouchableOpacity>
      {error && <Text style={styles.errorText}>{error}</Text>}

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView
          style={[styles.overlay, topMode && styles.overlayTop]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* fundo separado da gaveta: tocar na busca não fecha a janela */}
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={[styles.sheet, topMode && styles.sheetTop, topMode && visibleH ? { maxHeight: visibleH - 8 } : null]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{label ?? 'Selecionar'}</Text>
              <TouchableOpacity onPress={() => setOpen(false)}>
                <Ionicons name="close" size={22} color={Colors.gray500} />
              </TouchableOpacity>
            </View>
            {searchable && (
              <TextInput
                style={styles.search}
                value={query}
                onChangeText={setQuery}
                placeholder="Buscar..."
                placeholderTextColor={Colors.gray400}
                autoCorrect={false}
              />
            )}
            {onCreate && (
              <TouchableOpacity
                style={styles.create}
                onPress={() => { const q = query.trim(); setOpen(false); onCreate(q); }}
              >
                <Ionicons name="add-circle-outline" size={18} color={Colors.primary} />
                <Text style={styles.createText}>{(createLabel ?? '+ Novo').replace(/^\+\s*/, '')}{query.trim() ? `: "${query.trim()}"` : ''}</Text>
              </TouchableOpacity>
            )}
            <FlatList
              keyboardShouldPersistTaps="handled"
              data={shown}
              keyExtractor={(item) => item.value}
              renderItem={({ item }) => renderOption(item)}
              ListHeaderComponent={pinnedOptions.length ? (
                <View>
                  {pinnedOptions.map((o) => renderOption(o, `pin-${o.value}`))}
                  <View style={styles.pinSep} />
                </View>
              ) : null}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: Colors.gray700 },
  required: { color: Colors.danger },
  trigger: {
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.white,
  },
  triggerError: { borderColor: Colors.danger },
  triggerText: { fontSize: 15, color: Colors.text, flex: 1 },
  placeholder: { color: Colors.gray400 },
  errorText: { fontSize: 12, color: Colors.danger },

  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Colors.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '70%',
    paddingBottom: 24,
  },
  overlayTop: { justifyContent: 'flex-start' },
  sheetTop: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
    maxHeight: 440,
    paddingBottom: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  sheetTitle: { fontSize: 16, fontWeight: '600', color: Colors.text },
  search: {
    margin: 12,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16, // 16+ evita o zoom automático do iPhone ao focar
    color: Colors.text,
  },
  create: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
  },
  createText: { fontSize: 15, fontWeight: '600', color: Colors.primary, flex: 1 },
  pinSep: { height: StyleSheet.hairlineWidth, backgroundColor: Colors.gray300, marginHorizontal: 16, marginVertical: 6 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  optionSelected: { backgroundColor: Colors.primaryLight },
  optionText: { fontSize: 15, color: Colors.text, flex: 1 },
  optionTextSelected: { color: Colors.primary, fontWeight: '600' },
});
