import { supabase } from './supabase';

/** "7:5" / "07:05" / "0705" -> "07:05" ou null. */
export function normalizeTime(text: string): string | null {
  const t = (text ?? '').trim().replace('h', ':').replace('.', ':');
  let m = /^(\d{1,2}):(\d{1,2})$/.exec(t);
  if (!m && /^\d{3,4}$/.test(t)) m = [t, t.slice(0, t.length - 2), t.slice(-2)] as any;
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export async function saveTimes(id: string, start: string, end: string) {
  if (toMin(end) <= toMin(start)) throw new Error('O término precisa ser depois do início.');
  const { data, error } = await supabase.from('apontamentos').update({ start_time: start, end_time: end }).eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Não foi possível alterar (dia fechado ou sem permissão).');
}

export async function saveQuantity(fvId: string | null | undefined, apontamentoId: string, fieldId: string | null | undefined, value: string) {
  const v = value.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(v)) throw new Error('Quantidade inválida.');
  if (fvId) {
    const { data, error } = await supabase.from('apontamento_field_values').update({ value: v }).eq('id', fvId).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Não foi possível alterar a quantidade (dia fechado ou sem permissão).');
  } else {
    if (!fieldId) throw new Error('Esta tarefa não tem campo de quantidade.');
    const { error } = await supabase.from('apontamento_field_values').insert({ apontamento_id: apontamentoId, field_id: fieldId, value: v });
    if (error) throw error;
  }
}

export async function saveRecordPrice(apontamentoId: string, value: number | null) {
  const { error } = await supabase.rpc('set_record_price', { p_apontamento: apontamentoId, p_value: value });
  if (error) throw error;
}

export async function applyPriceRange(activityId: string, teamId: string, basis: string, from: string, to: string, value: number, projectId = '') {
  const { data, error } = await supabase.rpc('apply_price_range', {
    p_activity: activityId, p_team: teamId || null, p_basis: basis, p_from: from, p_to: to, p_value: value, p_project: projectId || null,
  });
  if (error) throw error;
  return data as { groups: number; records: number; exceptions_kept: number };
}
