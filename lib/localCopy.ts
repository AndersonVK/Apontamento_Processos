import { supabase } from './supabase';
import { dbReadAll, dbWriteAll, dbClear } from './localdb';

/**
 * Cópia local dos dados (cadastros + movimento recente), baixada do servidor numa chamada só
 * (função offline_snapshot) e guardada no banco local. Fica toda em memória para consulta rápida.
 * Cada atualização SUBSTITUI a cópia inteira (edições e exclusões do servidor chegam sozinhas).
 * Não inclui preços nem CPF.
 */
export interface LocalCopy {
  generated_at: string;
  window_from: string;
  teams: any[];
  employees: any[];
  employee_team_history: { id: string; employee_id: string; team_id: string; during: string }[];
  projects: any[];
  activities: any[];
  activity_fields: any[];
  activity_field_options: any[];
  profiles: any[];
  apontamentos: any[];
  apontamento_field_values: any[];
  absences: any[];
  idle_blocks: any[];
  employee_loans: any[];
  team_days: any[];
}

let current: LocalCopy | null = null;
let version = 0;
let loadedFromDisk = false;
let refreshing: Promise<boolean> | null = null;
let lastRefreshAt = 0;
const listeners = new Set<() => void>();

const emit = () => {
  version++;
  listeners.forEach((cb) => cb());
};

export function getLocalCopy(): LocalCopy | null {
  return current;
}
export function getLocalCopyVersion(): number {
  return version;
}
export function onLocalCopyChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Lê a cópia guardada no aparelho (funciona sem internet). */
export async function loadLocalCopy(): Promise<void> {
  if (loadedFromDisk) return;
  try {
    const all = await dbReadAll();
    if (all.generated_at) {
      current = all as unknown as LocalCopy;
      emit();
    }
  } catch {}
  loadedFromDisk = true;
}

/** Baixa e substitui a cópia. Sem internet ou com erro, mantém a que já existe. `force` ignora o intervalo mínimo. */
export function refreshLocalCopy(force = false): Promise<boolean> {
  if (refreshing) return refreshing;
  if (!force && Date.now() - lastRefreshAt < 30000) return Promise.resolve(false);
  refreshing = (async () => {
    try {
      await loadLocalCopy();
      const { data, error } = await supabase.rpc('offline_snapshot');
      if (error || !data) return false;
      const snap = data as LocalCopy;
      await dbWriteAll(snap as unknown as Record<string, any>);
      current = snap;
      lastRefreshAt = Date.now();
      emit();
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Ao sair da conta: apaga a cópia deste aparelho. */
export async function clearLocalCopy(): Promise<void> {
  current = null;
  loadedFromDisk = false;
  lastRefreshAt = 0;
  try {
    await dbClear();
  } catch {}
  emit();
}
