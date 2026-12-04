import { Stack } from 'expo-router';
import { BackButton } from '../../../components/ui/BackButton';
import { Colors } from '../../../constants/colors';

export default function FuncionariosLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: Colors.white },
        headerTitleStyle: { fontWeight: '700', color: Colors.text },
        headerShadowVisible: false,
        headerTintColor: Colors.primary,
        headerLeft: () => <BackButton />,
        headerBackTitle: 'Voltar',
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="new" options={{ title: 'Novo funcionário' }} />
      <Stack.Screen name="[id]" options={{ title: 'Funcionário' }} />
    </Stack>
  );
}
