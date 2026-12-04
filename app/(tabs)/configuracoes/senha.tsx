import { useGoBack } from '../../../lib/nav';
import React, { useState } from 'react';
import { Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../../lib/supabase';
import { Input } from '../../../components/ui/Input';
import { Button } from '../../../components/ui/Button';
import { showMessage } from '../../../lib/dialog';
import { Colors } from '../../../constants/colors';

export default function AlterarSenhaScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (password.length < 8) return setError('A senha precisa ter pelo menos 8 caracteres.');
    if (password !== confirm) return setError('As duas senhas não são iguais.');
    setError('');
    setSaving(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (err) {
      setError(/same|different/i.test(err.message) ? 'Escolha uma senha diferente da atual.' : err.message);
      return;
    }
    showMessage('Senha alterada', 'Use a nova senha no próximo login.');
    goBack();
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Alterar minha senha</Text>
      <Input
        label="Nova senha"
        value={password}
        onChangeText={(v) => { setPassword(v); setError(''); }}
        secureTextEntry
        autoCapitalize="none"
        placeholder="Mínimo 8 caracteres"
      />
      <Input
        label="Repita a nova senha"
        value={confirm}
        onChangeText={(v) => { setConfirm(v); setError(''); }}
        secureTextEntry
        autoCapitalize="none"
        error={error}
        onSubmitEditing={handleSave}
      />
      <Button title="Salvar nova senha" onPress={handleSave} loading={saving} fullWidth size="lg" />
      <Text style={styles.hint}>Esqueceu a senha? Peça a um gerente ou diretor para redefinir em Configurações → Usuários.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text },
  hint: { fontSize: 12, color: Colors.textSecondary, lineHeight: 18 },
});
