import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { newId } from './outbox';
import { notifyQueueChange } from './events';
import { QTY_FIELD_NAME } from './payBasis';
import { showMessage } from './dialog';
import { Activity } from '../types';

// Atividades criadas no aparelho (com ou sem internet). O id é gerado aqui; o envio ao servidor
// acontece na sincronização, ANTES dos lançamentos que usam a atividade.

export interface PendingActivity {
  id: string;
  name: string;
  qty_field_id: string | null; // id do campo "Quantidade" (null = pago por hora)
  unit: string | null;
  created_at: string;
  rejections: number;
  last_error?: string;
}

const KEY = 'pending_activities';

export const normName = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export async function getPendingActivities(): Promise<PendingActivity[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PendingActivity[]) : [];
  } catch {
    return [];
  }
}

async function save(list: PendingActivity[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
}

export async function isPendingActivity(id: string): Promise<boolean> {
  return (await getPendingActivities()).some((p) => p.id === id);
}

/** Cria a atividade só no aparelho; a sincronização envia depois. */
export async function createPendingActivity(name: string, hasQty: boolean, unit: string): Promise<PendingActivity> {
  const p: PendingActivity = {
    id: newId(),
    name: name.replace(/\s+/g, ' ').trim(),
    qty_field_id: hasQty ? newId() : null,
    unit: hasQty ? unit.trim() || null : null,
    created_at: new Date().toISOString(),
    rejections: 0,
  };
  await save([...(await getPendingActivities()), p]);
  notifyQueueChange();
  return p;
}

/** Formato de Activity para a atividade pendente aparecer nas listas e formulários. */
export function pendingToActivity(p: PendingActivity): Activity {
  return {
    id: p.id,
    name: p.name,
    active: true,
    created_at: p.created_at,
    fields: p.qty_field_id
      ? [{
          id: p.qty_field_id,
          activity_id: p.id,
          name: QTY_FIELD_NAME,
          field_type: 'number',
          unit: p.unit,
          required: true,
          sort_order: 0,
          options: [],
        }]
      : [],
  };
}

export interface ActivityRemap {
  from: string;
  to: string;
  /** campo Quantidade local → campo Quantidade da atividade existente (null = a existente não tem) */
  qtyFrom: string | null;
  qtyTo: string | null;
}

/**
 * Envia as atividades pendentes. Se o servidor já tinha uma com o mesmo nome, devolve o remapeamento
 * para trocar nos lançamentos ainda não enviados. 'network' = sem rede de verdade.
 */
export async function flushPendingActivities(
  remap: (r: ActivityRemap) => Promise<void>
): Promise<'ok' | 'network'> {
  let list = await getPendingActivities();
  for (const p of list) {
    if (p.rejections >= 5) continue;
    const { data, error } = await supabase.rpc('ensure_activity', {
      p_id: p.id,
      p_name: p.name,
      p_qty_field_id: p.qty_field_id,
      p_unit: p.unit,
    });
    if (error) {
      if (!error.code) return 'network';
      list = (await getPendingActivities()).map((x) =>
        x.id === p.id ? { ...x, rejections: x.rejections + 1, last_error: error.message } : x
      );
      await save(list);
      continue;
    }
    if (data?.activity_id && data.activity_id !== p.id) {
      await remap({ from: p.id, to: data.activity_id, qtyFrom: p.qty_field_id, qtyTo: data.qty_field_id ?? null });
    }
    await save((await getPendingActivities()).filter((x) => x.id !== p.id));
    notifyQueueChange();
    if (data?.field_added) {
      showMessage(
        'Atividade atualizada',
        `"${p.name}" já existia e era paga por hora. Ela agora tem o campo Quantidade. Os lançamentos antigos continuam pagos por hora; os novos valem por quantidade.`
      );
    }
  }
  return 'ok';
}
