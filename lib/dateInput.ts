import { formatDateBr } from './date';

/** Só dígitos, com as barras no lugar: "12112026" -> "12/11/2026". */
export function maskBrDate(text: string): string {
  const d = (text ?? '').replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** "12/11/2026" -> "2026-11-12"; null se incompleta ou se a data não existe (31/02). */
export function parseBrDate(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((text ?? '').trim());
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const y = Number(m[3]);
  if (y < 2000 || mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(y, mo, 0).getDate();
  if (d > last) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export const isoToBr = (iso: string) => formatDateBr(iso);

export type DateCheck = { ok: true; iso: string } | { ok: false; error: string };

/** Valida a data digitada contra os limites (menor e maior data permitidas). */
export function checkDate(text: string, opts: { min?: string; max?: string; minNote?: string }): DateCheck {
  const iso = parseBrDate(text);
  if (!iso) return { ok: false, error: 'Data inválida. Use dia/mês/ano, por exemplo 12/11/2026.' };
  if (opts.max && iso > opts.max) return { ok: false, error: 'A data não pode ser futura.' };
  if (opts.min && iso < opts.min) {
    return { ok: false, error: `A data não pode ser antes de ${formatDateBr(opts.min)}${opts.minNote ? ` (${opts.minNote})` : ''}.` };
  }
  return { ok: true, iso };
}
