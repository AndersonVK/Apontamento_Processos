import { ActivityField } from '../types';

/** Campo que define o pagamento por quantidade (mesmo nome usado no banco: pay_basis). */
export const QTY_FIELD_NAME = 'Quantidade';

export const quantityFieldOf = (fields?: ActivityField[] | null): ActivityField | undefined =>
  (fields ?? []).find((f) => f.name === QTY_FIELD_NAME);

/** Campos que aparecem no formulário: sem o de quantidade quando o lançamento é "pagar por hora". */
export function visibleFields(fields: ActivityField[] | undefined | null, noQuantity: boolean): ActivityField[] {
  const q = quantityFieldOf(fields);
  return (fields ?? []).filter((f) => !(noQuantity && q && f.id === q.id));
}

/** A quantidade pode ficar para depois: deixa de ser obrigatória (os demais campos continuam). */
export function relaxQuantity(fields: ActivityField[] | undefined | null): ActivityField[] {
  const q = quantityFieldOf(fields);
  return (fields ?? []).map((f) => (q && f.id === q.id ? { ...f, required: false } : f));
}

/** Tira o valor de quantidade quando o lançamento é "pagar por hora". */
export function dropQuantityValue(
  fields: ActivityField[] | undefined | null,
  values: Record<string, string>,
  noQuantity: boolean
): Record<string, string> {
  const q = quantityFieldOf(fields);
  if (!noQuantity || !q) return values;
  const { [q.id]: _removed, ...rest } = values;
  return rest;
}
