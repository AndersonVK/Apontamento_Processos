import React, { useState } from 'react';
import { Tabs, useRouter, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../contexts/AuthContext';
import { Colors } from '../../constants/colors';
import { Platform, View, Text, Pressable, StyleSheet } from 'react-native';
import { Sheet } from '../../components/ui/Sheet';
import { UnassignedBanner } from '../../components/layout/UnassignedBanner';
import { useEmployees } from '../../hooks/useEmployees';
import { useActivities } from '../../hooks/useActivities';

export default function TabsLayout() {
  const { profile } = useAuth();
  // mantém funcionários e atividades guardados no aparelho para uso offline
  useEmployees(false);
  useActivities();
  const isManager = profile?.role === 'director' || profile?.role === 'manager';
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuItems = [
    ...(isManager ? [{ title: 'Relatórios', icon: 'bar-chart-outline', path: '/relatorios' }] : []),
    ...(isManager ? [{ title: 'Preços', icon: 'cash-outline', path: '/precos' }] : []),
    { title: 'Configurações', icon: 'settings-outline', path: '/configuracoes' },
  ] as const;
  const inMenuArea = menuItems.some((m) => pathname.startsWith(m.path));

  return (
    <View style={{ flex: 1 }}>
    <UnassignedBanner />
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.gray400,
        tabBarStyle: {
          borderTopWidth: 1,
          borderTopColor: Colors.border,
          backgroundColor: Colors.white,
          // no navegador não há barra de status/home a desviar: barra mais baixa, sem folga em branco
          ...(Platform.OS === 'web'
            ? { height: 'calc(62px + env(safe-area-inset-bottom, 0px))' as any, paddingTop: 4, paddingBottom: 'calc(4px + env(safe-area-inset-bottom, 0px))' as any }
            : { height: Platform.OS === 'ios' ? 88 : 60, paddingBottom: Platform.OS === 'ios' ? 24 : 8 }),
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        headerStyle: { backgroundColor: Colors.white },
        headerTitleStyle: { fontWeight: '700', color: Colors.text },
        headerShadowVisible: false,
      }}
    >
      <Tabs.Screen
        name="apontamentos"
        options={{
          title: 'Apontamentos',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="clipboard-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="funcionarios"
        options={{
          title: 'Funcionários',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" size={size} color={color} />
          ),
          href: profile?.role !== 'worker' ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="atividades"
        options={{
          title: 'Atividades',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="hammer-outline" size={size} color={color} />
          ),
          href: profile?.role !== 'worker' ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="relatorios"
        options={{
          title: 'Relatórios',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="bar-chart-outline" size={size} color={color} />
          ),
          href: null,
        }}
      />
      <Tabs.Screen
        name="precos"
        options={{
          title: 'Preços',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="cash-outline" size={size} color={color} />
          ),
          href: null,
        }}
      />
      <Tabs.Screen
        name="configuracoes"
        options={{
          title: 'Configurações',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="settings-outline" size={size} color={color} />
          ),
          href: null,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: 'Menu',
          headerShown: false,
          tabBarIcon: ({ size }) => (
            <Ionicons name="menu" size={size} color={inMenuArea ? Colors.primary : Colors.gray400} />
          ),
          tabBarLabelStyle: { fontSize: 11, fontWeight: '600', color: inMenuArea ? Colors.primary : Colors.gray400 },
        }}
        listeners={{ tabPress: (e) => { e.preventDefault(); setMenuOpen(true); } }}
      />
    </Tabs>
    <Sheet visible={menuOpen} title="Menu" onClose={() => setMenuOpen(false)}>
      {menuItems.map((m) => (
        <Pressable
          key={m.path}
          style={styles.menuItem}
          onPress={() => { setMenuOpen(false); router.navigate(m.path as any); }}
        >
          <Ionicons name={m.icon as any} size={22} color={Colors.gray700} />
          <Text style={styles.menuText}>{m.title}</Text>
        </Pressable>
      ))}
    </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  menuText: { fontSize: 16, fontWeight: '600', color: Colors.text },
});
