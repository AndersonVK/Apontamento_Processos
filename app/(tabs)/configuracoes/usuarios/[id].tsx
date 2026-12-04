import { useGoBack } from '../../../../lib/nav';
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '../../../../lib/supabase';
import { useAuth } from '../../../../contexts/AuthContext';
import { Profile, Team, UserRole } from '../../../../types';
import { ROLE_LABELS } from '../../../../constants/roles';
import { Input } from '../../../../components/ui/Input';
import { Select } from '../../../../components/ui/Select';
import { Button } from '../../../../components/ui/Button';
import { Colors } from '../../../../constants/colors';
import { callAdminUsers, generatePassword } from '../../../../lib/adminUsers';
import { showMessage, confirmAction } from '../../../../lib/dialog';

export default function UsuarioEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile: me } = useAuth();
  const router = useRouter();
  const goBack = useGoBack();
  const [target, setTarget] = useState<Profile | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<UserRole>('worker');
  const [teamId, setTeamId] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [saving, setSaving] = useState(false);
  const [newPassword, setNewPassword] = useState(generatePassword());
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    (async () => {
      const [p, t] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', id).single(),
        supabase.from('teams').select('*').order('name'),
      ]);
      if (p.data) {
        setTarget(p.data as Profile);
        setName(p.data.name);
        setRole(p.data.role);
        setTeamId(p.data.team_id ?? '');
      }
      setTeams((t.data as Team[]) ?? []);
    })();
  }, [id]);

  if (!target || !me) return null;

  const isSelf = target.id === me.id;
  const iAmDirector = me.role === 'director';
  // Gerente não mexe em Diretor/Gerente (o banco também bloqueia)
  const locked = !iAmDirector && (target.role === 'director' || target.role === 'manager');
  const roleOptions = (iAmDirector
    ? (['director', 'manager', 'leader', 'worker'] as UserRole[])
    : (['leader', 'worker'] as UserRole[])
  ).map((r) => ({ label: ROLE_LABELS[r], value: r }));

  async function handleReset() {
    if (newPassword.length < 8) {
      showMessage('Senha curta', 'A senha precisa ter pelo menos 8 caracteres.');
      return;
    }
    if (!(await confirmAction('Redefinir senha', `Trocar a senha de ${target!.name}? A senha antiga deixa de valer.`, 'Redefinir', true))) return;
    setResetting(true);
    try {
      await callAdminUsers({ action: 'reset_password', profile_id: id, password: newPassword });
      showMessage('Senha redefinida', `Nova senha de ${target!.name}: ${newPassword}\n\nPasse à pessoa; ela pode trocar em Configurações → Alterar minha senha.`);
      setNewPassword(generatePassword());
    } catch (e: any) {
      showMessage('Não foi possível redefinir', e?.message ?? 'Tente novamente.');
    } finally {
      setResetting(false);
    }
  }

  async function handleSave() {
    if (!name.trim()) return;
    setSaving(true);
    const { error, data } = await supabase
      .from('profiles')
      .update({ name: name.trim(), role, team_id: teamId || null })
      .eq('id', id)
      .select('id');
    setSaving(false);
    if (error || !data?.length) {
      showMessage('Erro', error?.message ?? 'Sem permissão para alterar este usuário.');
      return;
    }
    goBack();
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Editar usuário</Text>
      {locked && <Text style={styles.warn}>Apenas o Diretor pode alterar este usuário.</Text>}
      <Input label="Nome" value={name} onChangeText={setName} required editable={!locked} />
      <Select
        label="Perfil"
        options={roleOptions}
        value={role}
        onChange={(v) => setRole(v as UserRole)}
      />
      {isSelf && (
        <Text style={styles.hint}>
          Cuidado: se você rebaixar o seu próprio perfil, perde o acesso a esta tela.
        </Text>
      )}
      <Select
        label="Equipe"
        placeholder="Sem equipe"
        options={[{ label: 'Sem equipe', value: '' }, ...teams.map((t) => ({ label: t.name, value: t.id }))]}
        value={teamId}
        onChange={setTeamId}
      />
      <Text style={styles.hint}>
        A mudança vale no próximo login da pessoa. Para o líder aparecer como líder da equipe, use Configurações → Equipes.
      </Text>
      <Button title="Salvar" onPress={handleSave} loading={saving} disabled={locked} fullWidth size="lg" />

      {!locked && !isSelf && (
        <View style={styles.resetBox}>
          <Text style={styles.resetTitle}>Redefinir senha</Text>
          <Text style={styles.hint}>Use quando a pessoa esquecer a senha. Ela entra com a senha nova e pode trocá-la depois.</Text>
          <Input label="Nova senha" value={newPassword} onChangeText={setNewPassword} autoCapitalize="none" autoCorrect={false} />
          <Button title="Gerar outra" onPress={() => setNewPassword(generatePassword())} variant="secondary" size="sm" />
          <Button title="Redefinir senha" onPress={handleReset} loading={resetting} variant="danger" fullWidth />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.text },
  warn: { fontSize: 13, color: Colors.danger },
  resetBox: { gap: 10, backgroundColor: Colors.white, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: Colors.border },
  resetTitle: { fontSize: 15, fontWeight: '700', color: Colors.text },
  hint: { fontSize: 12, color: Colors.textSecondary, lineHeight: 18 },
});
