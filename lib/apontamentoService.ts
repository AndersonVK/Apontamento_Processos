import NetInfo from '@react-native-community/netinfo';
import { supabase } from './supabase';
import { saveOffline } from './offline';
import { notifyQueueChange, isNetworkError, syncPending } from './sync';
import { cacheSet } from './cache';
import { isPendingActivity } from './pendingActivities';
import { Activity, ApontamentoFormData, OfflineMeta } from '../types';

/** Dados de exibição guardados junto do registro (para listar sem internet). */
export function buildMeta(
  employeeName: string,
  activity: Activity | undefined,
  fieldValues: Record<string, string>,
  projectName: string,
  noQuantity = false
): OfflineMeta {
  const q = (activity?.fields ?? []).find((f) => f.name === 'Quantidade');
  return {
    ...(q && !noQuantity && !(fieldValues[q.id] ?? '') ? { pending_qty: true } : {}),
    ...(noQuantity ? { no_quantity: true } : {}),
    employee_name: employeeName,
    activity_name: activity?.name ?? 'Atividade',
    project_name: projectName,
    fields: (activity?.fields ?? [])
      .filter((f) => (fieldValues[f.id] ?? '') !== '')
      .map((f) => {
        const raw = fieldValues[f.id];
        const value =
          f.field_type === 'select' ? f.options?.find((o) => o.value === raw)?.label ?? raw : raw;
        return { field_id: f.id, name: f.name, value, unit: f.unit, field_type: f.field_type };
      }),
  };
}

export function lastActivityKey(profileId: string) {
  return `last_activity:${profileId}`;
}

export function lastProjectKey(profileId: string) {
  return `last_project:${profileId}`;
}

/**
 * Grava um apontamento: direto no servidor se houver rede; se não houver
 * (ou o servidor não responder), guarda na fila local para enviar depois.
 * Erros de regra do servidor (ex.: permissão) são lançados.
 */
export async function submitApontamento(
  form: ApontamentoFormData,
  leaderId: string,
  meta: OfflineMeta,
  /** Se informado, é chamado quando o servidor achar conflito (horário sobreposto / falta). false = cancelar. */
  onConflict?: (c: { overlap?: { start: string; end: string }; absence: boolean }) => Promise<boolean>
): Promise<'online' | 'queued' | 'cancelled'> {
  async function saveLocally(): Promise<'queued'> {
    await saveOffline(form, leaderId, meta);
    notifyQueueChange();
    return 'queued';
  }

  cacheSet(lastActivityKey(leaderId), form.activity_id);
  cacheSet(lastProjectKey(leaderId), form.project_id);

  const net = await NetInfo.fetch();
  if (net.isConnected === false) return saveLocally();
  // atividade criada no aparelho e ainda não enviada: o lançamento segue pela fila (vai depois dela)
  if (await isPendingActivity(form.activity_id)) {
    const r = await saveLocally();
    syncPending().catch(() => {});
    return r;
  }

  try {
    // uma única ida ao servidor: confere conflitos, grava o apontamento e os campos
    const row = {
      employee_id: form.employee_id,
      activity_id: form.activity_id,
      project_id: form.project_id,
      leader_id: leaderId,
      work_date: form.work_date,
      start_time: form.start_time,
      end_time: form.end_time || null,
      notes: form.notes || null,
      no_quantity: !!form.no_quantity,
    };
    const fields = Object.entries(form.field_values)
      .filter(([, v]) => v !== '')
      .map(([field_id, value]) => ({ field_id, value }));

    let { data, error } = await supabase.rpc('save_apontamento', { p_row: row, p_fields: fields, p_force: !onConflict });
    if (error) throw error;
    if (data?.status === 'conflict') {
      const ok = await onConflict!({
        overlap: data.overlap_start ? { start: data.overlap_start, end: data.overlap_end } : undefined,
        absence: !!data.absence,
      });
      if (!ok) return 'cancelled';
      ({ data, error } = await supabase.rpc('save_apontamento', { p_row: row, p_fields: fields, p_force: true }));
      if (error) throw error;
    }
    notifyQueueChange();
    // envio da fila fica para depois, para não disputar a rede com a tela seguinte
    setTimeout(() => syncPending().catch(() => {}), 1500);
    return 'online';
  } catch (e: any) {
    if (isNetworkError(e)) return saveLocally();
    if (e?.code === '42501') {
      throw new Error('Este dia está fechado (ou você não tem permissão). Peça a um gerente para reabrir.');
    }
    throw e;
  }
}
