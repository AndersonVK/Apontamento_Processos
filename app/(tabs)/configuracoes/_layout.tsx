import { Stack } from 'expo-router';
import { BackButton } from '../../../components/ui/BackButton';
import { Colors } from '../../../constants/colors';

export default function ConfiguracoesLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: Colors.white },
        headerTitleStyle: { fontWeight: '700', color: Colors.text },
        headerShadowVisible: false,
        headerTintColor: Colors.primary,
        headerLeft: () => <BackButton />,
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="equipes/index" options={{ title: 'Equipes' }} />
      <Stack.Screen name="equipes/[id]" options={{ title: 'Equipe' }} />
      <Stack.Screen name="projetos/index" options={{ title: 'Projetos' }} />
      <Stack.Screen name="projetos/[id]" options={{ title: 'Projeto' }} />
      <Stack.Screen name="senha" options={{ title: 'Alterar senha' }} />
      <Stack.Screen name="usuarios/new" options={{ title: 'Novo usuário' }} />
      <Stack.Screen name="usuarios/index" options={{ title: 'Usuários' }} />
      <Stack.Screen name="usuarios/[id]" options={{ title: 'Usuário' }} />
    </Stack>
  );
}
