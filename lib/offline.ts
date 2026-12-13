import * as SQLite from 'expo-sqlite';
import { ApontamentoFormData, OfflineMeta } from '../types';

let db: SQLite.SQLiteDatabase | null = null;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!db) {
    db = await SQLite.openDatabaseAsync('agroapp.db');
    await initSchema(db);
  }
  return db;
}

async function initSchema(db: SQLite.SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS offline_apontamentos (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      activity_id TEXT NOT NULL,
      project_id TEXT NOT NULL DEFAULT '',
      leader_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      notes TEXT,
      field_values TEXT NOT NULL DEFAULT '{}',
      synced INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      meta TEXT NOT NULL DEFAULT '{}',
      last_error TEXT
    );
  `);
  // bancos criados antes da coluna meta
  try {
    await db.execAsync(`ALTER TABLE offline_apontamentos ADD COLUMN meta TEXT NOT NULL DEFAULT '{}'`);
  } catch {}
  try {
    await db.execAsync(`ALTER TABLE offline_apontamentos ADD COLUMN project_id TEXT NOT NULL DEFAULT ''`);
  } catch {}
  try {
    await db.execAsync(`ALTER TABLE offline_apontamentos ADD COLUMN last_error TEXT`);
  } catch {}
}

export interface OfflineApontamento {
  id: string;
  employee_id: string;
  activity_id: string;
  project_id: string;
  leader_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  notes: string | null;
  field_values: Record<string, string>;
  synced: boolean;
  created_at: string;
  retry_count: number;
  last_error?: string | null;
  meta: OfflineMeta;
}

export async function saveOffline(
  data: ApontamentoFormData,
  leaderId: string,
  meta: OfflineMeta
): Promise<string> {
  const db = await getDb();
  const id = `local_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const now = new Date().toISOString();

  await db.runAsync(
    `INSERT INTO offline_apontamentos
      (id, employee_id, activity_id, project_id, leader_id, work_date, start_time, end_time, notes, field_values, synced, created_at, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    [
      id,
      data.employee_id,
      data.activity_id,
      data.project_id,
      leaderId,
      data.work_date,
      data.start_time,
      data.end_time,
      data.notes || null,
      JSON.stringify(data.field_values),
      now,
      JSON.stringify(meta),
    ]
  );
  return id;
}

export async function getPendingSync(): Promise<OfflineApontamento[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    `SELECT * FROM offline_apontamentos WHERE synced = 0 ORDER BY created_at ASC`
  );
  return rows.map((r) => ({
    ...r,
    field_values: JSON.parse(r.field_values || '{}'),
    meta: JSON.parse(r.meta || '{}'),
    synced: r.synced === 1,
  }));
}

export async function markSynced(localId: string) {
  const db = await getDb();
  await db.runAsync(
    `UPDATE offline_apontamentos SET synced = 1 WHERE id = ?`,
    [localId]
  );
}

export async function incrementRetry(localId: string, message?: string) {
  const db = await getDb();
  await db.runAsync(
    `UPDATE offline_apontamentos SET retry_count = retry_count + 1, last_error = ? WHERE id = ?`,
    [message ?? null, localId]
  );
}

/** Dá nova chance a um registro recusado (zera as tentativas e o erro). */
export async function resetRetry(localId: string) {
  const db = await getDb();
  await db.runAsync(`UPDATE offline_apontamentos SET retry_count = 0, last_error = NULL WHERE id = ?`, [localId]);
}

export async function deleteOffline(localId: string) {
  const db = await getDb();
  await db.runAsync(`DELETE FROM offline_apontamentos WHERE id = ?`, [localId]);
}

/** Troca a atividade (e o campo de quantidade) nos lançamentos ainda não enviados. */
export async function remapOfflineActivity(from: string, to: string, qtyFrom: string | null, qtyTo: string | null) {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(`SELECT id, field_values, meta FROM offline_apontamentos WHERE activity_id = ? AND synced = 0`, [from]);
  for (const r of rows) {
    const { fv, meta } = remapValues(JSON.parse(r.field_values || '{}'), JSON.parse(r.meta || '{}'), qtyFrom, qtyTo);
    await db.runAsync(`UPDATE offline_apontamentos SET activity_id = ?, field_values = ?, meta = ? WHERE id = ?`, [to, JSON.stringify(fv), JSON.stringify(meta), r.id]);
  }
}

function remapValues(fv: Record<string, string>, meta: any, qtyFrom: string | null, qtyTo: string | null) {
  if (qtyFrom && qtyFrom in fv) {
    const { [qtyFrom]: qty, ...rest } = fv;
    if (qtyTo) return { fv: { ...rest, [qtyTo]: qty }, meta };
    // a atividade existente não tem quantidade: o lançamento passa a ser pago por hora
    return { fv: rest, meta: { ...meta, no_quantity: true } };
  }
  return { fv, meta };
}
