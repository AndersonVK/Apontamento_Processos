// Cálculos da tela de preços do dia. Sem dependências do app, para testar isoladamente.

/** Ganho por mês = ganho por hora x 8h x 22 dias (regra combinada). */
export const MONTH_HOURS = 8 * 22;

export interface PricingPerson {
  employee_id: string;
  name: string;
  hours: number;
  qty: number | null;
  is_exception: boolean;
  exc_value: number | null;
}

export interface PricingGroup {
  activity_id: string;
  activity_name: string;
  project_id: string;
  project_name: string;
  /** base do preço deste grupo: por quantidade ou por hora */
  basis: 'quantidade' | 'hora';
  has_qty: boolean;
  /** a atividade costuma ter quantidade (então 'hora' aqui é lançamento sem quantidade) */
  activity_has_qty: boolean;
  unit: string | null;
  ref_price: number | null;
  daily_price: number | null;
  prev_price: number | null;
  prev_date: string | null;
  history: { date: string; value: number }[];
  prev_qty: number | null;
  prev_hours: number | null;
  people: PricingPerson[];
}

export const groupKey = (g: { activity_id: string; project_id: string; basis: string }) => `${g.activity_id}|${g.project_id}|${g.basis}`;

/** "4,5" / "4.5" / "" -> número ou null. */
export function parsePrice(text: string): number | null {
  const t = (text ?? '').trim().replace(',', '.');
  if (t === '' || !/^\d*\.?\d*$/.test(t) || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Preço pequeno precisa de mais casas (0,04); a partir de 1 real, duas. */
export function roundPrice(v: number): number {
  return v < 1 ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100;
}

export function priceToText(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  return String(Number(v.toFixed(4))).replace('.', ',');
}

/** 1234.5 -> "1.234,50" (casas fixas ou até `maxDec` quando o valor é pequeno). */
export function formatMoney(v: number, decimals = 2): string {
  const neg = v < 0;
  const fixed = Math.abs(v).toFixed(decimals);
  const [int, dec] = fixed.split('.');
  const withDots = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${withDots}${dec ? ',' + dec : ''}`;
}

export function formatPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const s = String(Number(v.toFixed(4)));
  const dec = s.includes('.') ? s.split('.')[1].length : 0;
  return 'R$ ' + formatMoney(v, Math.max(2, Math.min(4, dec)));
}

/** Preço que vale para a pessoa: o dela (exceção) ou o do grupo. */
export function personPrice(p: PricingPerson, groupPrice: number | null): number | null {
  return p.is_exception && p.exc_value !== null ? p.exc_value : groupPrice;
}

/** Ganho por hora da pessoa. Atividade por quantidade: preço x quantidade / horas. Por hora: o próprio preço. */
export function hourlyEarning(g: PricingGroup, p: PricingPerson, groupPrice: number | null): number | null {
  const price = personPrice(p, groupPrice);
  if (price === null) return null;
  if (!g.has_qty) return price;
  if (p.qty === null || !(p.hours > 0)) return null;
  return (price * p.qty) / p.hours;
}

export const monthlyEarning = (hourly: number | null): number | null => (hourly === null ? null : hourly * MONTH_HOURS);

export interface GroupStats {
  min: number | null;
  avg: number | null;
  max: number | null;
  monthlyAvg: number | null;
  cost: number; // custo do grupo no dia com o preço informado
  people: number;
  totalQty: number | null;
  totalHours: number;
  productivityPct: number | null; // produção por hora hoje x média dos 7 dias anteriores
}

export function groupStats(g: PricingGroup, groupPrice: number | null): GroupStats {
  const earns = g.people.map((p) => hourlyEarning(g, p, groupPrice)).filter((x): x is number => x !== null);
  const avg = earns.length ? earns.reduce((a, b) => a + b, 0) / earns.length : null;
  let cost = 0;
  for (const p of g.people) {
    const price = personPrice(p, groupPrice);
    if (price === null) continue;
    cost += g.has_qty ? price * (p.qty ?? 0) : price * p.hours;
  }
  const totalHours = g.people.reduce((a, p) => a + p.hours, 0);
  const totalQty = g.has_qty ? g.people.reduce((a, p) => a + (p.qty ?? 0), 0) : null;
  let productivityPct: number | null = null;
  if (g.has_qty && totalQty !== null && totalHours > 0 && g.prev_qty && g.prev_hours && g.prev_hours > 0) {
    const today = totalQty / totalHours;
    const before = g.prev_qty / g.prev_hours;
    if (before > 0) productivityPct = Math.round((today / before - 1) * 100);
  }
  return {
    min: earns.length ? Math.min(...earns) : null,
    avg,
    max: earns.length ? Math.max(...earns) : null,
    monthlyAvg: monthlyEarning(avg),
    cost,
    people: g.people.length,
    totalQty,
    totalHours,
    productivityPct,
  };
}

export type GroupState = 'confirmed' | 'changed' | 'suggested' | 'empty';

/** Estado do grupo conforme o que está digitado e o que já está salvo. */
export function groupState(g: PricingGroup, input: string): GroupState {
  const v = parsePrice(input);
  if (v === null) return 'empty';
  if (g.daily_price !== null) return Math.abs(v - g.daily_price) < 1e-9 ? 'confirmed' : 'changed';
  return 'suggested';
}

/** Preço sugerido enquanto o dia não foi confirmado: o de ontem (último dia precificado) ou a referência. */
export function suggestedPrice(g: PricingGroup): number | null {
  return g.daily_price ?? g.prev_price ?? g.ref_price;
}

/** Ajuste em % sobre a base (referência; se não houver, o último preço). */
export function adjustPrice(base: number, pct: number): number {
  return roundPrice(base * (1 + pct / 100));
}
