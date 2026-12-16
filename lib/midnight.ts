// Virada de meia-noite: um lançamento que termina "antes" de começar (ex.: 22:00–06:00)
// vira dois registros, um em cada dia de calendário (22:00–24:00 e 00:00–06:00 do dia seguinte).
// Sem dependências do app para poder ser testado isoladamente.

export interface TimedPart {
  dayOffset: 0 | 1; // 0 = dia do lançamento, 1 = dia seguinte
  start: string;
  end: string;
  minutes: number;
}

export function toMin(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Término anterior ao início = o turno passa da meia-noite. */
export function crossesMidnight(start: string, end: string): boolean {
  const s = toMin(start);
  const e = toMin(end);
  return s !== null && e !== null && e < s;
}

/** Duração total em minutos (considera a virada da meia-noite); null se inválido ou zero. */
export function totalMinutes(start: string, end: string): number | null {
  const s = toMin(start);
  const e = toMin(end);
  if (s === null || e === null || s === e) return null;
  return e > s ? e - s : 1440 - s + e;
}

/** Divide em partes por dia de calendário. Sem virada, devolve uma parte só. */
export function splitAcrossMidnight(start: string, end: string): TimedPart[] {
  const s = toMin(start);
  const e = toMin(end);
  // sem horário final: lançamento em andamento (uma parte só, sem término)
  if (s !== null && !end) return [{ dayOffset: 0, start, end: '', minutes: 0 }];
  if (s === null || e === null || s === e) return [];
  if (e > s) return [{ dayOffset: 0, start, end, minutes: e - s }];
  const parts: TimedPart[] = [];
  if (1440 - s > 0) parts.push({ dayOffset: 0, start, end: '24:00', minutes: 1440 - s });
  if (e > 0) parts.push({ dayOffset: 1, start: '00:00', end, minutes: e });
  return parts;
}

function trimNumber(n: number): string {
  return String(Number(n.toFixed(2)));
}

/**
 * Divide os valores dos campos entre as partes: número proporcional ao tempo de cada parte
 * (a soma bate com o total), lista de opções igual nas duas.
 */
export function splitFieldValues(
  fields: { id: string; field_type: 'number' | 'select' }[],
  values: Record<string, string>,
  parts: { minutes: number }[]
): Record<string, string>[] {
  if (parts.length <= 1) return [values];
  const total = parts.reduce((a, p) => a + p.minutes, 0);
  const out: Record<string, string>[] = parts.map(() => ({}));
  for (const f of fields) {
    const raw = values[f.id];
    if (raw === undefined || raw === '') continue;
    const n = Number(String(raw).replace(',', '.'));
    if (f.field_type === 'number' && Number.isFinite(n)) {
      let used = 0;
      parts.forEach((p, i) => {
        const v = i === parts.length - 1 ? n - used : Math.round(((n * p.minutes) / total) * 100) / 100;
        used += v;
        out[i][f.id] = trimNumber(v);
      });
    } else {
      parts.forEach((_, i) => (out[i][f.id] = raw));
    }
  }
  return out;
}
