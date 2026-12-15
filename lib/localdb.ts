import * as SQLite from 'expo-sqlite';

// Banco local da cópia dos dados (nativo: SQLite). Um par chave → JSON por coleção.
// A versão web (localdb.web.ts) usa IndexedDB, sem o limite de ~5 MB do localStorage.

let db: SQLite.SQLiteDatabase | null = null;

async function open() {
  if (!db) {
    db = await SQLite.openDatabaseAsync('localcopy.db');
    await db.execAsync('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
  }
  return db;
}

export async function dbReadAll(): Promise<Record<string, any>> {
  const d = await open();
  const rows = await d.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM kv');
  const out: Record<string, any> = {};
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value);
    } catch {}
  }
  return out;
}

/** Troca TODO o conteúdo numa transação (tudo ou nada). */
export async function dbWriteAll(data: Record<string, any>): Promise<void> {
  const d = await open();
  await d.withTransactionAsync(async () => {
    await d.runAsync('DELETE FROM kv');
    for (const [k, v] of Object.entries(data)) {
      await d.runAsync('INSERT INTO kv (key, value) VALUES (?, ?)', [k, JSON.stringify(v)]);
    }
  });
}

export async function dbClear(): Promise<void> {
  const d = await open();
  await d.runAsync('DELETE FROM kv');
}
