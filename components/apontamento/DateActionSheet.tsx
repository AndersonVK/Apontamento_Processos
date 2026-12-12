import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet } from '../ui/Sheet';
import { CalendarSheet } from './CalendarSheet';
import { addDaysIso, formatDateLabel, localDateIso } from '../../lib/date';
import { checkDate, isoToBr, maskBrDate, parseBrDate } from '../../lib/dateInput';
import { Colors } from '../../constants/colors';

interface Props {
  visible: boolean;
  title: string;
  /** o que vai acontecer ao confirmar (uma frase) */
  description?: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger' | 'success';
  /** data sugerida ao abrir (padrão: hoje) */
  initial?: string;
  /** menor data permitida (ex.: depois do último dia fechado) e o motivo mostrado ao usuário */
  minDate?: string;
  minNote?: string;
  /** maior data permitida (padrão: hoje) */
  maxDate?: string;
  onClose: () => void;
  /** grava; se lançar erro, a mensagem aparece na janela e nada é fechado */
  onConfirm: (iso: string) => Promise<void>;
}

const TONES = {
  primary: { bg: Colors.primary },
  danger: { bg: Colors.danger },
  success: { bg: '#15803d' },
};

/**
 * Janela para informar a data de uma mudança: atalhos, data digitada (dd/mm/aaaa) ou calendário.
 * Confirmar já grava (onConfirm) — não depende do botão Salvar do formulário.
 */
export function DateActionSheet({
  visible, title, description, confirmLabel, tone = 'primary', initial, minDate, minNote, maxDate, onClose, onConfirm,
}: Props) {
  const today = localDateIso();
  const max = maxDate ?? today;
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [calOpen, setCalOpen] = useState(false);

  useEffect(() => {
    if (visible) {
      const start = initial && initial <= max ? initial : max;
      const safe = minDate && start < minDate ? minDate : start;
      setText(isoToBr(safe));
      setError('');
      setBusy(false);
    }
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const monthStart = today.slice(0, 8) + '01';
  const shortcuts = useMemo(() => {
    const list: { label: string; iso: string }[] = [
      { label: 'Hoje', iso: today },
      { label: 'Ontem', iso: addDaysIso(today, -1) },
      { label: 'Início do mês', iso: monthStart },
    ];
    if (minDate && minDate <= max && !list.some((s) => s.iso === minDate)) {
      list.push({ label: 'Menor data', iso: minDate });
    }
    return list.filter((s) => s.iso <= max && (!minDate || s.iso >= minDate));
  }, [today, monthStart, minDate, max]);

  const check = checkDate(text, { min: minDate, max, minNote });
  const parsed = parseBrDate(text);

  async function confirm() {
    if (!check.ok) { setError(check.error); return; }
    setBusy(true);
    setError('');
    try {
      await onConfirm(check.iso);
      onClose();
    } catch (e: any) {
      setError(e?.message ?? 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet visible={visible} title={title} onClose={busy ? () => {} : onClose}>
        {description ? <Text style={styles.desc}>{description}</Text> : null}

        <View style={styles.chips}>
          {shortcuts.map((s) => (
            <Pressable
              key={s.label}
              style={[styles.chip, parsed === s.iso && styles.chipOn]}
              onPress={() => { setText(isoToBr(s.iso)); setError(''); }}
              accessibilityLabel={`Data: ${s.label}`}
            >
              <Text style={[styles.chipText, parsed === s.iso && styles.chipTextOn]}>{s.label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.row}>
          <TextInput
            style={[styles.input, (error || (text.length === 10 && !check.ok)) && { borderColor: Colors.danger }]}
            value={text}
            onChangeText={(t) => { setText(maskBrDate(t)); setError(''); }}
            placeholder="dd/mm/aaaa"
            placeholderTextColor={Colors.gray400}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={10}
            accessibilityLabel="Data"
          />
          <Pressable style={styles.calBtn} onPress={() => setCalOpen(true)} accessibilityLabel="Abrir calendário">
            <Ionicons name="calendar-outline" size={20} color={Colors.primary} />
          </Pressable>
        </View>
        {check.ok ? <Text style={styles.label}>{formatDateLabel(check.iso)}</Text> : null}

        <Text style={styles.limits}>
          {minDate ? `Menor data permitida: ${isoToBr(minDate)}${minNote ? ` (${minNote})` : ''}. ` : ''}A data não pode ser futura.
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : text.length === 10 && !check.ok ? <Text style={styles.error}>{check.error}</Text> : null}

        <Pressable
          style={[styles.confirm, { backgroundColor: TONES[tone].bg }, (busy || !check.ok) && { opacity: 0.5 }]}
          disabled={busy || !check.ok}
          onPress={confirm}
          accessibilityLabel={confirmLabel}
        >
          {busy ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.confirmText}>{confirmLabel}</Text>}
        </Pressable>
        <Pressable style={styles.cancel} onPress={onClose} disabled={busy}>
          <Text style={styles.cancelText}>Cancelar</Text>
        </Pressable>
      </Sheet>

      <CalendarSheet
        visible={calOpen}
        selected={parsed ?? today}
        teamId={null}
        showMarks={false}
        minDate={minDate}
        title={title}
        onSelect={(iso) => { setText(isoToBr(iso > max ? max : iso)); setError(''); setCalOpen(false); }}
        onClose={() => setCalOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  desc: { fontSize: 13, color: Colors.textSecondary, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: Colors.gray100 },
  chipOn: { backgroundColor: Colors.primaryLight },
  chipText: { fontSize: 13, fontWeight: '700', color: Colors.gray700 },
  chipTextOn: { color: Colors.primaryDark },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1, minWidth: 0, borderWidth: 1.5, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 18, fontWeight: '700', color: Colors.text, backgroundColor: Colors.white,
  },
  calBtn: { padding: 12, borderRadius: 10, backgroundColor: Colors.primaryLight },
  label: { fontSize: 13, color: Colors.primaryDark, fontWeight: '600', marginTop: -4 },
  limits: { fontSize: 12, color: Colors.gray500, lineHeight: 17 },
  error: { fontSize: 13, color: Colors.danger, fontWeight: '600', lineHeight: 18 },
  confirm: { alignItems: 'center', justifyContent: 'center', borderRadius: 12, paddingVertical: 14 },
  confirmText: { color: Colors.white, fontWeight: '700', fontSize: 15 },
  cancel: { alignItems: 'center', paddingVertical: 10 },
  cancelText: { color: Colors.gray600, fontWeight: '600', fontSize: 14 },
});
