import React from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/colors";

interface Props {
  checked: boolean;
  onToggle: () => void;
}

/** "Sem quantidade, pagar por hora": escolha explícita quando o líder não tem o número.
 *  Fica logo abaixo do campo de quantidade, compacta e à direita. */
export function NoQuantityRow({ checked, onToggle }: Props) {
  return (
    <View style={styles.box}>
      <Pressable style={styles.row} onPress={onToggle} hitSlop={8}>
        <Text style={styles.label}>Sem quantidade: pagar por hora</Text>
        <View style={[styles.checkbox, checked && styles.checkboxOn]}>
          {checked && (
            <Ionicons name="checkmark" size={11} color={Colors.white} />
          )}
        </View>
      </Pressable>
      {checked ? (
        <Text style={styles.hint}>
          Será pago pelas horas trabalhadas. Se achar a quantidade depois, edite
          o lançamento e preencha.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // o -10 aproxima da caixa de cima (o espaço entre campos é 16)
  box: { alignItems: "flex-end", gap: 4, marginTop: -10 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { fontSize: 12, color: Colors.gray600 },
  checkbox: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: Colors.gray400,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.white,
  },
  checkboxOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  hint: {
    fontSize: 11,
    color: Colors.textSecondary,
    lineHeight: 15,
    textAlign: "right",
  },
});
