import { useCallback } from 'react';
import { useRouter, usePathname, useNavigation } from 'expo-router';

/**
 * Voltar que nunca deixa a pessoa presa: se não há tela anterior (página recarregada,
 * link direto, depois de salvar), vai para a lista da seção atual (ex.: /funcionarios).
 */
export function useGoBack() {
  const router = useRouter();
  const pathname = usePathname();
  const navigation = useNavigation();
  return useCallback(() => {
    // pilha desta seção com mais de uma tela? Se não, esta é a primeira tela (página recarregada/link direto)
    if ((navigation.getState()?.routes?.length ?? 0) > 1) {
      router.back();
    } else {
      const root = '/' + (pathname.split('/').filter(Boolean)[0] ?? 'apontamentos');
      router.replace(root as any);
    }
  }, [router, navigation, pathname]);
}
