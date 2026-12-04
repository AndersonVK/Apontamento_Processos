// Simulador de preço por tarefa. Sem dependências do app, para testar isoladamente.
// Critério: o preço deve fazer o mais lento da tarefa chegar ao salário mínimo-alvo e o mais rápido
// ao máximo-alvo, considerando a produção por hora e um mês de `days` dias x `hoursPerDay` horas.

export type Basis = 'quantidade' | 'hora';

export interface SimRecord {
  id?: string;
  start_time?: string;
  end_time?: string;
  qty_fv_id?: string | null;
  activity_id?: string;
  activity_name?: string;
  unit?: string | null;
  qty_field_id?: string | null;
  team_name?: string | null;
  employee_id: string;
  name: string;
  work_date: string;
  project_id: string | null;
  project_name: string | null;
  basis: Basis;
  hours: number;
  qty: number | null;
  price: number | null;
  is_exception: boolean;
}

export interface SimParams {
  targetMin: number; // ganho mensal do mais lento
  targetMax: number; // ganho mensal do mais rápido
  days: number; // dias úteis por mês
  hoursPerDay: number;
  minRecordHours: number; // lançamentos com menos horas ficam de fora
  minDays: number; // pessoa com menos dias na tarefa fica de fora
  ignoreExceptions: boolean; // ignora lançamentos com preço próprio
}

export const DEFAULT_PARAMS: SimParams = {
  targetMin: 2100,
  targetMax: 3500,
  days: 22,
  hoursPerDay: 8,
  minRecordHours: 1,
  minDays: 2,
  // o preço não muda a produção por hora; só ignore se a exceção for um caso fora do padrão
  ignoreExceptions: false,
};

export interface SimPerson {
  employee_id: string;
  name: string;
  days: number;
  records: number;
  hours: number;
  qty: number | null;
  rate: number | null; // produção por hora (só por quantidade)
  flag: 'slow' | 'fast' | null; // muito abaixo / acima da mediana
}

export type WarnLevel = 'alto' | 'medio' | 'info';
export interface SimWarning {
  level: WarnLevel;
  title: string;
  detail: string;
}

export interface SimBand {
  slowest: SimPerson | null;
  fastest: SimPerson | null;
  priceMin: number | null; // mais lento chega ao targetMin
  priceMax: number | null; // mais rápido chega ao targetMax
  inverted: boolean;
}

export interface SimResult {
  basis: Basis;
  people: SimPerson[];
  band: SimBand;
  warnings: SimWarning[];
  /** por lançamento (mesma ordem da entrada): por que ficou fora da conta, ou null se entrou */
  rowReasons: (string | null)[];
  counts: {
    total: number;
    used: number;
    otherBasis: number;
    short: number;
    shortHours: number;
    exceptions: number;
    noQty: number;
    longRecords: number;
    daysInPeriod: number;
    medianRate: number | null;
  };
}

/** 8.5 -> "8:30" (horas e minutos normais). */
export function formatHM(h: number): string {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** "8:30" -> 8.5. Só aceita h:mm (minutos 00 a 59); outra coisa devolve null. */
export function parseHM(text: string): number | null {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec((text ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]) + Number(m[2]) / 60;
  return h <= 24 ? h : null;
}

export const monthHours = (p: SimParams) => p.days * p.hoursPerDay;

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Ganho mensal de uma pessoa com o preço testado. */
export function monthlyEarning(person: SimPerson, price: number, basis: Basis, p: SimParams): number | null {
  if (basis === 'hora') return price * monthHours(p);
  if (person.rate === null) return null;
  return price * person.rate * monthHours(p);
}

export function simulate(records: SimRecord[], basis: Basis, p: SimParams, projectsSelected: boolean): SimResult {
  const mh = monthHours(p);
  const warnings: SimWarning[] = [];
  const otherBasis = records.filter((r) => r.basis !== basis);
  const mine = records.filter((r) => r.basis === basis);
  const daysInPeriod = new Set(mine.map((r) => r.work_date)).size;

  const short = mine.filter((r) => !(r.hours >= p.minRecordHours));
  const afterShort = mine.filter((r) => r.hours >= p.minRecordHours);
  const exceptions = afterShort.filter((r) => r.is_exception);
  const afterExc = p.ignoreExceptions ? afterShort.filter((r) => !r.is_exception) : afterShort;
  const noQty = basis === 'quantidade' ? afterExc.filter((r) => r.qty === null) : [];
  const usable = basis === 'quantidade' ? afterExc.filter((r) => r.qty !== null) : afterExc;
  const longRecords = usable.filter((r) => r.hours > 10).length;

  type Acc = { id: string; name: string; dates: Set<string>; records: number; hours: number; qty: number };
  const byPerson = new Map<string, Acc>();
  for (const r of usable) {
    const a = byPerson.get(r.employee_id) ?? { id: r.employee_id, name: r.name, dates: new Set<string>(), records: 0, hours: 0, qty: 0 };
    a.dates.add(r.work_date);
    a.records += 1;
    a.hours += r.hours;
    a.qty += r.qty ?? 0;
    byPerson.set(r.employee_id, a);
  }
  const all = [...byPerson.values()];
  const kept = all.filter((a) => a.dates.size >= p.minDays && a.hours > 0);
  const droppedFewDays = all.filter((a) => a.dates.size < p.minDays || !(a.hours > 0));

  let people: SimPerson[] = kept.map((a) => ({
    employee_id: a.id,
    name: a.name,
    days: a.dates.size,
    records: a.records,
    hours: a.hours,
    qty: basis === 'quantidade' ? a.qty : null,
    rate: basis === 'quantidade' ? a.qty / a.hours : null,
    flag: null,
  }));

  const medianRate = basis === 'quantidade' ? median(people.map((x) => x.rate as number)) : null;
  if (medianRate !== null && people.length >= 3) {
    people = people.map((x) => ({
      ...x,
      flag: (x.rate as number) > medianRate * 1.4 ? 'fast' : (x.rate as number) < medianRate * 0.6 ? 'slow' : null,
    }));
  }
  people.sort((a, b) => (basis === 'quantidade' ? (a.rate as number) - (b.rate as number) : b.hours - a.hours) || a.name.localeCompare(b.name));

  let band: SimBand;
  if (basis === 'quantidade') {
    const slowest = people[0] ?? null;
    const fastest = people.length ? people[people.length - 1] : null;
    const priceMin = slowest && slowest.rate ? p.targetMin / (mh * slowest.rate) : null;
    const priceMax = fastest && fastest.rate ? p.targetMax / (mh * fastest.rate) : null;
    band = { slowest, fastest, priceMin, priceMax, inverted: priceMin !== null && priceMax !== null && priceMin > priceMax };
  } else {
    band = { slowest: null, fastest: null, priceMin: p.targetMin / mh, priceMax: p.targetMax / mh, inverted: false };
  }

  // ---- distorções, sempre visíveis ----
  const names = (xs: { name: string }[]) => xs.map((x) => x.name.split(' ').slice(0, 2).join(' ')).join(', ');
  if (people.length === 0) {
    warnings.push({ level: 'alto', title: 'Sem dados suficientes', detail: 'Nenhuma pessoa tem lançamentos válidos neste período com os filtros atuais.' });
  } else if (people.length < 3) {
    warnings.push({ level: 'alto', title: `Só ${people.length} pessoa(s) na conta`, detail: 'Com menos de 3 pessoas, o mais lento e o mais rápido são pouco confiáveis.' });
  }
  if (daysInPeriod > 0 && daysInPeriod < 5) {
    warnings.push({ level: 'medio', title: `Só ${daysInPeriod} dia(s) de dados`, detail: 'Período curto: um dia ruim ou bom pesa muito. Amplie o período.' });
  }
  if (band.inverted) {
    warnings.push({
      level: 'alto',
      title: 'A faixa se inverteu',
      detail: 'O preço que leva o mais lento a ' + p.targetMin + ' já passa o mais rápido de ' + p.targetMax + '. A diferença de produção é grande demais para um preço só: olhe os extremos antes de decidir.',
    });
  }
  const outliers = people.filter((x) => x.flag);
  if (outliers.length) {
    warnings.push({
      level: 'medio',
      title: `Produção muito diferente da mediana: ${names(outliers)}`,
      detail: 'Quem está 40% acima ou 40% abaixo da mediana puxa a faixa. Veja se é caso isolado (dia diferente, quantidade errada) antes de usar o extremo.',
    });
  }
  if (short.length) {
    warnings.push({
      level: 'info',
      title: `${short.length} lançamento(s) com menos de ${formatHM(p.minRecordHours)} h ficaram de fora`,
      detail: 'Lançamentos muito curtos distorcem a produção por hora. Altere o mínimo de horas se quiser incluí-los.',
    });
  }
  if (droppedFewDays.length) {
    warnings.push({
      level: 'info',
      title: `Poucos dias na tarefa (menos de ${p.minDays}): ${names(droppedFewDays)}`,
      detail: 'Essas pessoas ficaram de fora porque um dia só não mostra o ritmo normal.',
    });
  }
  if (exceptions.length) {
    warnings.push({
      level: 'info',
      title: `${exceptions.length} lançamento(s) com preço próprio (exceção) ${p.ignoreExceptions ? 'ignorados' : 'incluídos'}`,
      detail: p.ignoreExceptions ? 'Preço próprio foi combinado fora do padrão da tarefa.' : 'Estão contando na produção, mesmo tendo preço combinado fora do padrão.',
    });
  }
  if (otherBasis.length) {
    warnings.push({
      level: 'medio',
      title: `${otherBasis.length} lançamento(s) da mesma tarefa na outra base de pagamento`,
      detail: basis === 'quantidade'
        ? 'São lançamentos sem quantidade (pagos por hora). Não entram nesta conta; a produção real dessas pessoas pode estar maior que a mostrada.'
        : 'São lançamentos com quantidade (pagos por quantidade). Não entram na simulação por hora.',
    });
  }
  if (noQty.length) {
    warnings.push({ level: 'medio', title: `${noQty.length} lançamento(s) sem quantidade válida`, detail: 'Ficaram de fora da conta por quantidade.' });
  }
  if (longRecords) {
    warnings.push({ level: 'info', title: `${longRecords} lançamento(s) com mais de 10 h`, detail: 'Podem ser hora extra ou lançamento errado; conferem na lista de lançamentos.' });
  }
  if (!projectsSelected) {
    const projs = new Set(usable.map((r) => r.project_id));
    if (projs.size > 1) {
      warnings.push({ level: 'info', title: 'Vários projetos na mesma conta', detail: 'Cada projeto/cultura pode ter ritmo diferente. Escolha um projeto para comparar o mesmo serviço.' });
    }
  }
  warnings.push({ level: 'info', title: 'A qualidade (A/B/C) não entra na conta', detail: 'A simulação olha só quantidade e horas.' });

  const keptIds = new Set(people.map((x) => x.employee_id));
  const rowReasons = records.map((r) => {
    if (r.basis !== basis) return basis === 'quantidade' ? 'Sem quantidade (por hora)' : 'Por quantidade';
    if (!(r.hours >= p.minRecordHours)) return `Menos de ${formatHM(p.minRecordHours)} h`;
    if (p.ignoreExceptions && r.is_exception) return 'Preço próprio';
    if (basis === 'quantidade' && r.qty === null) return 'Sem quantidade';
    if (!keptIds.has(r.employee_id)) return `Menos de ${p.minDays} dias`;
    return null;
  });

  if (people.length === 0 && mine.length + otherBasis.length > 0) {
    const cnt = new Map<string, number>();
    for (const r of rowReasons) if (r) cnt.set(r, (cnt.get(r) ?? 0) + 1);
    const why = [...cnt.entries()].map(([k, n]) => `${n} × ${k.toLowerCase()}`).join('; ');
    const w = warnings.find((x) => x.title === 'Sem dados suficientes');
    if (w) w.detail = `Todos os ${rowReasons.length} lançamentos ficaram fora da conta: ${why || 'sem horas válidas'}. Ajuste os filtros em "Metas e filtros" (por exemplo, desmarque "Ignorar preço próprio") ou troque a base.`;
  }

  return {
    basis,
    people,
    band,
    warnings,
    rowReasons,
    counts: {
      total: mine.length,
      used: usable.length,
      otherBasis: otherBasis.length,
      short: short.length,
      shortHours: short.reduce((a, r) => a + r.hours, 0),
      exceptions: exceptions.length,
      noQty: noQty.length,
      longRecords,
      daysInPeriod,
      medianRate,
    },
  };
}

/** Preços de atalho entre os extremos da faixa. */
export function bandPrices(b: SimBand): { min: number | null; mid: number | null; max: number | null } {
  const { priceMin, priceMax } = b;
  const mid = priceMin !== null && priceMax !== null ? (priceMin + priceMax) / 2 : null;
  return { min: priceMin, mid, max: priceMax };
}

/** Arredonda para uma casa de preço usável (4 casas até 1 real, 2 acima). */
export function roundToPriceStep(v: number): number {
  return v < 1 ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100;
}
