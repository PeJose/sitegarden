import { DatabaseSync } from 'node:sqlite'

// For tests: a database that takes nothing more, with the error and the lost transaction of a full disk. Gives a way to make room again.
export function fill(file: string): () => void {
  const db = new DatabaseSync(file), tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name)
  const all = tables.flatMap((t) => ['INSERT', 'UPDATE', 'DELETE'].map((on) => [`full_${t}_${on}`, `CREATE TRIGGER full_${t}_${on} BEFORE ${on} ON ${t} BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END`]))
  all.forEach(([, sql]) => db.exec(sql))
  return () => { all.forEach(([name]) => db.exec(`DROP TRIGGER ${name}`)); db.close() }
}
