import type { ActivityField } from '../types';

/** Digitando: só dígitos e UM separador decimal; a vírgula vira ponto (40,5 -> 40.5). */
export function sanitizeNumberInput(text: string): string {
  let t = text.replace(/[^0-9.,]/g, '').replace(',', '.');
  const first = t.indexOf('.');
  if (first !== -1) t = t.slice(0, first + 1) + t.slice(first + 1).replace(/[.,]/g, '');
  return t;
}

/** Valor final para gravar: "40." -> "40", ".5" -> "0.5", "" ou "." -> "". */
export function finalizeNumber(text: string): string {
  let t = sanitizeNumberInput((text ?? '').trim());
  if (t === '' || t === '.') return '';
  if (t.startsWith('.')) t = '0' + t;
  if (t.endsWith('.')) t = t.slice(0, -1);
  return t;
}

/** Na tela o brasileiro vê vírgula. */
export function displayNumber(v: string): string {
  return (v ?? '').replace('.', ',');
}

/** Ajusta os campos numéricos de um conjunto de valores antes de validar/gravar. */
export function finalizeFieldValues(
  fields: Pick<ActivityField, 'id' | 'field_type'>[] | undefined,
  values: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = { ...values };
  for (const f of fields ?? []) {
    if (f.field_type === 'number' && f.id in out) out[f.id] = finalizeNumber(out[f.id]);
  }
  return out;
}
