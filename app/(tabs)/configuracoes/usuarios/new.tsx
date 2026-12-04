import { useGoBack } from '../../../../lib/nav';
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../../../lib/supabase';
import { useAuth } from '../../../../contexts/AuthContext';
import { Team, UserRole } from '../../../../types';
import { ROLE_LABELS } from '../../../../constants/roles';
import { callAdminUsers, generatePassword } from '../../../../lib/adminUsers';
import { showMessage } from '../../../../lib/dialog';
import { Input } from '../../../../components/ui/Input';
import { Select } from '../../../../components/ui/Select';
import { Button } from '../../../../components/ui/Button';
import { Colors } from '../../../../constants/colors';

export default function NovoUsuarioScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const { profile: me } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState(generatePassword());
  const [role, setRole] = useState<UserRole>('leader');
  const [teamId, setTeamId] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from('teams').select('*').order('name').then(({ data }) => setTeams((data as Team[]) ?? []));
  }, []);

  // Diretor cria qualquer perfil; Gerente só Líder e Operário (o servidor também confere)
  const roleOptions = (me?.role === 'director'
    ? (['director', 'manager', 'leader', 'worker'] as UserRole[])
    : (['leader', 'worker'] as UserRole[])
  ).map((r) => ({ label: ROLE_LABELS[r], value: r }));

  async function handleSave() {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Informe o nome';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errs.email = 'E-mail inválido';
    if (password.length < 8) errs.password = 'Mínimo 8 caracteres';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    try {
      await callAdminUsers({
        action: 'create',
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        role,
        team_id: teamId || null,
      });
      showMessage(
        'Usuário criado',
        `Entrada: ${email.trim().toLowerCase()}\nSenha temporária: ${password}\n\nPasse estes dados à pessoa e peça para trocar a senha em Configurações → Alterar minha senha.`
      );
      goBack();
    } catch (e: any) {
      showMessage('Não foi possível criar', e?.message ?? 'Tente novamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Novo usuário</Text>
      <Input label="Nome" value={name} onChangeText={(v) => { setName(v); setErrors((e) => ({ ...e, name: '' })); }} placeholder="Ex: Maria Souza" error={errors.name} required />
      <Input
        label="E-mail (será o login)"
        value={email}
        onChangeText={(v) => { setEmail(v); setErrors((e) => ({ ...e, email: '' })); }}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="nome@empresa.com.br"
        error={errors.email}
        required
      />
      <View style={{ gap: 8 }}>
        <Input
          label="Senha temporária"
          value={password}
          onChangeText={(v) => { setPassword(v); setErrors((e) => ({ ...e, password: '' })); }}
          autoCapitalize="none"
          autoCorrect={false}
          error={errors.password}
          required
        />
        <Button title="Gerar outra senha" onPress={() => setPassword(generatePassword())} variant="secondary" size="sm" />
      </View>
      <Select label="Perfil" options={roleOptions} value={role} onChange={(v) => setRole(v as UserRole)} />
      <Select
        label="Equipe"
        placeholder="Sem equipe"
        options={[{ label: 'Sem equipe', value: '' }, ...teams.map((t) => ({ label: t.name, value: t.id }))]}
        value={teamId}
        onChange={setTeamId}
      />
      <Button title="Criar usuário" onPress={handleSave} loading={saving} fullWidth size="lg" />
      <Text style={styles.hint}>A senha aparece só agora: anote ou envie à pessoa. Depois, ela mesma pode trocá-la.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text },
  hint: { fontSize: 12, color: Colors.textSecondary, lineHeight: 18 },
});
