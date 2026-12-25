import { DatabaseSync } from 'node:sqlite'
import { log } from './log'

export interface StoredEvent { id: number; at: number; type: string; data: unknown }
export interface Rev { rev: number; at: number; source: string; yaml: string }
// Thrown when a revision is stored on top of a base that is no longer the latest.
export class DriftError extends Error {
  latest: number
  constructor(latest: number) { super(`server is at rev ${latest}`); this.latest = latest }
}
export interface HistoryRow { check_id: string; status: string; at: number; ms: number | null }
export interface ApiToken { id: number; name: string; created: number; last_used: number | null }
// A check's status changing: `prev` is null for its first result.
export interface StatusChange { check_id: string; prev: string | null; at: number }
// A node's status, when it began, and which checks counted.
export interface NodeStatus { status: string; since: number; checks: string }
// A browser that gets notifications. `endpoint` is a capability: whoever has it can send to the device, so it never leaves the server or reaches the log.
export interface PushDevice { id: number; endpoint: string; p256dh: string; auth: string; label: string; user: string; created: number; last_ok: number | null }
// An outage somebody is, or is about to be, notified of (see server/alerts.ts). `at`: when the node went down; `grp`: the shared notification it is part of.
export interface Alert { node: string; state: 'pending' | 'confirmed' | 'sent' | 'up'; at: number; grp: string | null }
// Something somebody did, or tried to do (see server/core/audit.ts). `times`: how often the same refused attempt was made.
export interface AuditRow { id: number; at: number; who: string; action: string; target: string; result: string; detail: string | null; times: number }
export interface Snapshot { node: string; check_id: string; status: string; at: number; detail: string | null; ms: number | null }

// The events the Activity list is made of. The indexes of version 10 hold only these: next to them `events` has every check result of a month. A query must repeat the same words, or SQLite does not use them.
const LOGGED = "type IN ('node.status', 'flow.started', 'flow.finished', 'config.applied', 'app.updated')", NODE = "json_extract(data, '$.node')"
// Of the status changes only what went wrong and what became of it.
const TROUBLE = "(type != 'node.status' OR json_extract(data, '$.status') IN ('down', 'degraded') OR (json_extract(data, '$.from') IN ('down', 'degraded') AND json_extract(data, '$.status') != 'working'))"

// Errors of our own database, as opposed to one that a plugin opened itself.
const ours = new WeakSet<object>()
export const isStorageError = (e: unknown) => typeof e === 'object' && e !== null && ours.has(e)
function own<T>(f: () => T): T {
  try { return f() } catch (e) { if ((e as { code?: string }).code === 'ERR_SQLITE_ERROR') ours.add(e as object); throw e }
}

// Everything the server remembers besides render artifacts. One writer, WAL; `user_version` is for later migrations.
export function openDb(file: string, now = Date.now) {
  const db = new DatabaseSync(file)
  const undo = () => { try { db.exec('ROLLBACK') } catch { /* SQLite has done it already, as it does when the disk is full */ } }
  db.exec('PRAGMA journal_mode=WAL')
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshots(node TEXT NOT NULL, check_id TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT, PRIMARY KEY(node, check_id));
      CREATE TABLE IF NOT EXISTS snapshot_history(node TEXT NOT NULL, check_id TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT);
      CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY, value TEXT NOT NULL, fetched_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kv(plugin TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(plugin, key));
      PRAGMA user_version=1`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 2) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS config_revs(rev INTEGER PRIMARY KEY, at INTEGER NOT NULL, source TEXT NOT NULL, yaml TEXT NOT NULL);
      PRAGMA user_version=2`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 3) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS snapshot_history_node ON snapshot_history(node);
      CREATE INDEX IF NOT EXISTS snapshot_history_at ON snapshot_history(at);
      CREATE INDEX IF NOT EXISTS events_at ON events(at);
      PRAGMA user_version=3`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 4) {
    // Rows older than the live window, kept for the M8 replay; M8 compacts them (dedupe, downsample).
    db.exec(`
      CREATE TABLE IF NOT EXISTS archive_events(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS archive_history(node TEXT NOT NULL, check_id TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT, ms INTEGER);
      CREATE INDEX IF NOT EXISTS archive_events_at ON archive_events(at);
      CREATE INDEX IF NOT EXISTS archive_history_at ON archive_history(at);
      PRAGMA user_version=4`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 5) {
    // Login sessions: only the SHA-256 of the cookie token is stored.
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions(id_hash TEXT PRIMARY KEY, user TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
      PRAGMA user_version=5`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 6) {
    // Generated API tokens: only the SHA-256 of the value is stored.
    db.exec(`
      CREATE TABLE IF NOT EXISTS api_tokens(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, last_used INTEGER);
      PRAGMA user_version=6`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 7) {
    // Where every check changed status, so the start of a status is found without reading its history. Filled once from all history, archive first.
    // Rows are streamed (no sort, constant memory) and it is one transaction, so a server killed halfway starts over.
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`
        DROP TABLE IF EXISTS status_changes;
        DROP TABLE IF EXISTS node_status;
        CREATE TABLE status_changes(id INTEGER PRIMARY KEY, node TEXT NOT NULL, check_id TEXT NOT NULL, prev TEXT, status TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE node_status(node TEXT PRIMARY KEY, status TEXT NOT NULL)`)
      const add = db.prepare('INSERT INTO status_changes(node, check_id, prev, status, at) VALUES(?, ?, ?, ?, ?)'), last = new Map<string, string>()
      for (const t of ['archive_history', 'snapshot_history', 'snapshots']) for (const r of db.prepare(`SELECT node, check_id, status, at FROM ${t} ORDER BY rowid`).iterate() as Iterable<{ node: string; check_id: string; status: string; at: number }>) {
        const k = `${r.check_id}@${r.node}`, prev = last.get(k)
        if (prev === r.status) continue
        add.run(r.node, r.check_id, prev ?? null, r.status, r.at)
        last.set(k, r.status)
      }
      // Triggers, so that an older version that runs on this file for a while (a downgrade) records its changes too.
      db.exec(`
        CREATE INDEX status_changes_node ON status_changes(node);
        CREATE TRIGGER IF NOT EXISTS snapshot_first AFTER INSERT ON snapshots BEGIN
          INSERT INTO status_changes(node, check_id, prev, status, at) VALUES(NEW.node, NEW.check_id, NULL, NEW.status, NEW.at);
        END;
        CREATE TRIGGER IF NOT EXISTS snapshot_changed AFTER UPDATE OF status ON snapshots WHEN OLD.status != NEW.status BEGIN
          INSERT INTO status_changes(node, check_id, prev, status, at) VALUES(NEW.node, NEW.check_id, OLD.status, NEW.status, NEW.at);
        END;
        PRAGMA user_version=7;
        COMMIT`)
    } catch (e) { undo(); throw e }
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 8) {
    // Phone notifications. A device removed in Settings leaves the hash of its endpoint in push_removed, so it does not sign up again by itself.
    db.exec(`
      CREATE TABLE IF NOT EXISTS push_devices(id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL, user TEXT NOT NULL, created INTEGER NOT NULL, last_ok INTEGER);
      CREATE TABLE IF NOT EXISTS push_removed(hash TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS alerts(node TEXT PRIMARY KEY, state TEXT NOT NULL, at INTEGER NOT NULL, grp TEXT);
      PRAGMA user_version=8`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 9) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, result TEXT NOT NULL, detail TEXT, times INTEGER NOT NULL DEFAULT 1);
      PRAGMA user_version=9`)
  }
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 10) {
    // Indexes only: an older version that runs on this file keeps them up to date by itself.
    db.exec(['events', 'archive_events'].map((t) => `
      CREATE INDEX IF NOT EXISTS ${t}_logged ON ${t}(type, at) WHERE ${LOGGED};
      CREATE INDEX IF NOT EXISTS ${t}_of_node ON ${t}(${NODE}, type, at) WHERE ${LOGGED};`).join('') + 'PRAGMA user_version=10')
  }
  for (const t of ['snapshots', 'snapshot_history']) if (!(db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).some((c) => c.name === 'ms')) db.exec(`ALTER TABLE ${t} ADD COLUMN ms INTEGER`)
  const q = <T>(sql: string) => { const s = db.prepare(sql); return { all: (...a: any[]) => own(() => s.all(...a)) as T[], get: (...a: any[]) => own(() => s.get(...a)) as T | undefined, run: (...a: any[]) => own(() => s.run(...a)) } }
  const insEvent = q('INSERT INTO events(at, type, data) VALUES(?, ?, ?)'), after = q<{ id: number; at: number; type: string; data: string }>('SELECT * FROM events WHERE id > ? ORDER BY id'), idBefore = q<{ m: number | null }>('SELECT MAX(id) AS m FROM events WHERE at < ?')
  const upsert = q('INSERT INTO snapshots(node, check_id, status, at, detail, ms) VALUES(?, ?, ?, ?, ?, ?) ON CONFLICT(node, check_id) DO UPDATE SET status=excluded.status, at=excluded.at, detail=excluded.detail, ms=excluded.ms')
  const hist = q('INSERT INTO snapshot_history(node, check_id, status, at, detail, ms) VALUES(?, ?, ?, ?, ?, ?)')
  const touch = q('UPDATE snapshots SET at = ? WHERE node = ? AND check_id = ?')
  const recent = q<HistoryRow>('SELECT check_id, status, at, ms FROM snapshot_history WHERE node = ? ORDER BY rowid DESC LIMIT ?')
  const changes = db.prepare('SELECT check_id, prev, at FROM status_changes WHERE node = ? ORDER BY id DESC')
  const addChange = q('INSERT INTO status_changes(node, check_id, prev, status, at) VALUES(?, ?, ?, ?, ?)')
  const ofNode = q<Snapshot>('SELECT * FROM snapshots WHERE node = ? ORDER BY check_id'), putStatus = q('INSERT OR REPLACE INTO node_status(node, status) VALUES(?, ?)'), delStatus = q('DELETE FROM node_status WHERE node = ?')
  const getCache = q<{ value: string; fetched_at: number }>('SELECT value, fetched_at FROM cache WHERE key = ?'), putCache = q('INSERT OR REPLACE INTO cache(key, value, fetched_at) VALUES(?, ?, ?)')
  const getKv = q<{ value: string }>('SELECT value FROM kv WHERE plugin = ? AND key = ?'), putKv = q('INSERT OR REPLACE INTO kv(plugin, key, value) VALUES(?, ?, ?)'), delKv = q('DELETE FROM kv WHERE plugin = ? AND key = ?')
  const latest = () => q<{ m: number | null }>('SELECT MAX(rev) AS m FROM config_revs').get()!.m ?? 0
  const insRev = q('INSERT INTO config_revs(rev, at, source, yaml) VALUES(?, ?, ?, ?)'), getRev = q<Rev>('SELECT * FROM config_revs WHERE rev = ?')
  const insSession = q('INSERT INTO sessions(id_hash, user, created, expires) VALUES(?, ?, ?, ?)'), getSession = q<{ user: string; expires: number }>('SELECT user, expires FROM sessions WHERE id_hash = ? AND expires > ?')
  const extSession = q('UPDATE sessions SET expires = ? WHERE id_hash = ?'), delSession = q('DELETE FROM sessions WHERE id_hash = ?')
  const insToken = q('INSERT INTO api_tokens(name, hash, created) VALUES(?, ?, ?)'), listTokens = q<ApiToken>('SELECT id, name, created, last_used FROM api_tokens ORDER BY id')
  const byHash = q<{ id: number; name: string; last_used: number | null }>('SELECT id, name, last_used FROM api_tokens WHERE hash = ?'), useToken = q('UPDATE api_tokens SET last_used = ? WHERE id = ?'), delToken = q('DELETE FROM api_tokens WHERE id = ?')
  const listDevices = q<PushDevice>('SELECT * FROM push_devices ORDER BY id'), oneDevice = q<PushDevice>('SELECT * FROM push_devices WHERE id = ?'), okDevice = q('UPDATE push_devices SET last_ok = ? WHERE id = ?'), delDevice = q('DELETE FROM push_devices WHERE id = ?')
  const putDevice = q('INSERT INTO push_devices(endpoint, p256dh, auth, label, user, created) VALUES(?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, user=excluded.user')
  const isRemoved = q('SELECT 1 FROM push_removed WHERE hash = ?'), addRemoved = q('INSERT OR REPLACE INTO push_removed(hash, at) VALUES(?, ?)'), delRemoved = q('DELETE FROM push_removed WHERE hash = ?')
  const listAlerts = q<Alert>('SELECT * FROM alerts ORDER BY at, node'), oneAlert = q<Alert>('SELECT * FROM alerts WHERE node = ?'), putAlert = q('INSERT OR REPLACE INTO alerts(node, state, at, grp) VALUES(?, ?, ?, ?)'), delAlert = q('DELETE FROM alerts WHERE node = ?')
  const insAudit = q("INSERT INTO audit(at, who, action, target, result) VALUES(?, ?, ?, ?, 'asked')"), setAudit = q('UPDATE audit SET result = ?, target = COALESCE(?, target), detail = ? WHERE id = ?'), listAudit = q<AuditRow>('SELECT * FROM audit ORDER BY at DESC, id DESC LIMIT ?')
  const oneAudit = q<AuditRow>('SELECT * FROM audit WHERE id = ?'), delAudit = q('DELETE FROM audit WHERE id = ?'), countAudit = q('UPDATE audit SET times = times + 1, at = ? WHERE id = ?')
  const likeAudit = q<{ id: number }>('SELECT id FROM audit WHERE id < ? AND result = ? AND who = ? AND action = ? AND target = ? AND detail IS ? AND at >= ? ORDER BY id DESC LIMIT 1')
  const trimRefused = q("DELETE FROM audit WHERE result = 'refused' AND id NOT IN (SELECT id FROM audit WHERE result = 'refused' ORDER BY at DESC, id DESC LIMIT ?)"), trimRest = q("DELETE FROM audit WHERE result != 'refused' AND id NOT IN (SELECT id FROM audit WHERE result != 'refused' ORDER BY at DESC, id DESC LIMIT ?)")
  const olderAudit = q<AuditRow>('SELECT * FROM audit WHERE (at, id) < (?, ?) ORDER BY at DESC, id DESC LIMIT ?')
  const logged = (['', `AND ${NODE} = ?`, `AND ${NODE} = ? AND json_extract(data, '$.to') = ?`]).map((of) => ['events', 'archive_events'].map((t) => q<{ id: number; at: number; type: string; data: string }>(`SELECT id, at, type, data FROM ${t} WHERE ${LOGGED} AND type = ? ${of} AND ${TROUBLE} AND (at, id) < (?, ?) ORDER BY at DESC, id DESC LIMIT ?`)))
  // For what may be lost: with a full disk the server goes on and says so in the log, now and then. False: it was not stored.
  let said = -Infinity
  function attempt(f: () => void): boolean {
    try { f() } catch (e) {
      if (Math.abs(now() - said) > 600_000) { said = now(); log.error(`[db] could not store something, going on without it: ${(e as Error).message}`) }
      return false
    }
    settleDebts()
    return true
  }
  // What must not be lost while the process runs: read as if it were stored, and written after the next thing that could be. null: removed.
  const alertsOwed = new Map<string, Alert | null>(), kvOwed = new Map<string, { plugin: string; key: string; value: unknown }>()
  const writeAlert = (node: string, a: Alert | null) => void (a ? putAlert.run(a.node, a.state, a.at, a.grp) : delAlert.run(node))
  function settleDebts() {
    if (!alertsOwed.size && !kvOwed.size) return
    try {
      db.exec('BEGIN') // all or nothing: an alert and its group belong together
      alertsOwed.forEach((a, node) => writeAlert(node, a))
      kvOwed.forEach(({ plugin, key, value }) => putKv.run(plugin, key, JSON.stringify(value)))
      db.exec('COMMIT')
      alertsOwed.clear(); kvOwed.clear()
    } catch { undo() } // still no room
  }
  function keepAlert(node: string, a: Alert | null) {
    alertsOwed.set(node, a) // first, so that what is stored next cannot bring back an older one
    attempt(() => { writeAlert(node, a); alertsOwed.delete(node) })
  }
  // Results that could not be stored, one for each check, until a later one can: the map shows them all the same. change: when it became this status, for `statusChanges`.
  const loose = new Map<string, { row: Snapshot; change?: StatusChange }>()
  function withLoose(rows: Snapshot[], node?: string) {
    const mine = [...loose.values()].map((l) => l.row).filter((r) => node === undefined || r.node === node)
    return mine.length ? [...rows.filter((r) => !loose.has(`${r.check_id}@${r.node}`)), ...mine].sort((a, b) => a.node < b.node ? -1 : a.node > b.node ? 1 : a.check_id < b.check_id ? -1 : 1) : rows
  }
  function keepLoose(row: Snapshot) {
    const key = `${row.check_id}@${row.node}`, before = withLoose(ofNode.all(row.node), row.node).find((r) => r.check_id === row.check_id)
    loose.set(key, { row, change: before?.status === row.status ? loose.get(key)?.change : { check_id: row.check_id, prev: before?.status ?? null, at: row.at } })
  }
  function saveSnapshot(node: string, checkId: string, status: string, detail?: string | null, ms?: number | null) {
    const at = now(), stored = attempt(() => {
      db.exec('BEGIN')
      try {
        const l = loose.get(`${checkId}@${node}`)
        if (l?.change) { // it changed while nothing could be stored: that is when it did, not now
          const { status: was, detail, ms } = l.row, stored = ofNode.all(node).find((r) => r.check_id === checkId)
          if (stored?.status === was) addChange.run(node, checkId, l.change.prev, was, l.change.at) // it went and came back
          else upsert.run(node, checkId, was, l.change.at, detail, ms)
          hist.run(node, checkId, was, l.change.at, detail, ms)
        }
        upsert.run(node, checkId, status, at, detail ?? null, ms ?? null) // its triggers fill status_changes
        hist.run(node, checkId, status, at, detail ?? null, ms ?? null)
        db.exec('COMMIT')
      } catch (e) { undo(); throw e }
    })
    if (stored) loose.delete(`${checkId}@${node}`)
    else keepLoose({ node, check_id: checkId, status, at, detail: detail ?? null, ms: ms ?? null })
  }
  return {
    attempt,
    settle: settleDebts, // once a minute, as it may be a while until something else is stored
    append(type: string, data: unknown): StoredEvent {
      const at = now(), r = insEvent.run(at, type, JSON.stringify(data))
      return { id: Number(r.lastInsertRowid), at, type, data }
    },
    eventsAfter: (id: number): StoredEvent[] => after.all(id).map((e) => ({ ...e, data: JSON.parse(e.data) })),
    // Stored events of one type that are older than (at, id), newest first; `of`: only those of a node, or of what went from it to another. The archive holds what is older than all of `events`.
    logged(type: string, of: [node: string, to?: string] | [], at: number, id: number, limit: number): { id: number; at: number; type: string; data: string }[] {
      const args = of.filter((x) => x !== undefined), [now, archive] = logged[args.length], rows = now.all(type, ...args, at, id, limit)
      if (rows.length < limit) rows.push(...archive.all(type, ...args, at, id, limit - rows.length))
      return rows // `data` as stored: most of them do not make it onto the page
    },
    lastEventIdBefore: (at: number) => idBefore.get(at)!.m ?? 0,
    lastEventId: () => q<{ m: number | null }>('SELECT MAX(id) AS m FROM events').get()!.m ?? 0,
    // Moves events and check history older than `olderThan` to the archive tables, in one transaction. `check.result` events are
    // dropped instead: the same results are in the archived history. Latest snapshots, config revisions, cache and kv stay.
    prune(olderThan: number) {
      db.exec('BEGIN')
      try {
        q("INSERT INTO archive_events(id, at, type, data) SELECT id, at, type, data FROM events WHERE at < ? AND type != 'check.result'").run(olderThan)
        q('INSERT INTO archive_history(node, check_id, status, at, detail, ms) SELECT node, check_id, status, at, detail, ms FROM snapshot_history WHERE at < ?').run(olderThan)
        const n = Number(q('DELETE FROM events WHERE at < ?').run(olderThan).changes) + Number(q('DELETE FROM snapshot_history WHERE at < ?').run(olderThan).changes)
        q('DELETE FROM sessions WHERE expires < ?').run(now()) // expired logins go with the daily prune
        q('DELETE FROM push_removed WHERE at < ?').run(now() - 365 * 86_400_000)
        db.exec('COMMIT')
        return n
      } catch (e) { undo(); throw e }
    },
    addSession: (idHash: string, user: string, expires: number) => void insSession.run(idHash, user, now(), expires),
    session: (idHash: string, at: number) => getSession.get(idHash, at), // undefined when unknown or expired
    extendSession: (idHash: string, expires: number) => void extSession.run(expires, idHash),
    removeSession: (idHash: string) => void delSession.run(idHash),
    addToken: (name: string, hash: string, at: number) => Number(insToken.run(name, hash, at).lastInsertRowid),
    tokens: () => listTokens.all(), // never the hash
    tokenByHash: (hash: string) => byHash.get(hash),
    touchToken: (id: number, at: number) => void useToken.run(at, id),
    removeToken: (id: number) => Number(delToken.run(id).changes) > 0,
    pushDevices: () => listDevices.all(),
    pushDevice: (id: number) => oneDevice.get(id),
    // Adds a device, or updates the one with this endpoint, which keeps its id.
    savePushDevice: (d: Omit<PushDevice, 'id' | 'last_ok'>) => { putDevice.run(d.endpoint, d.p256dh, d.auth, d.label, d.user, d.created); return listDevices.all().find((x) => x.endpoint === d.endpoint)!.id },
    pushDelivered: (id: number, at: number) => void okDevice.run(at, id),
    removePushDevice: (id: number) => void delDevice.run(id),
    pushRemoved: (hash: string) => !!isRemoved.get(hash),
    setPushRemoved: (hash: string, removed: boolean) => void (removed ? addRemoved.run(hash, now()) : delRemoved.run(hash)),
    // Oldest outage first. Alerts are kept in memory while they cannot be stored, or an outage that begins then would never be told.
    alerts: () => alertsOwed.size ? [...listAlerts.all().filter((a) => !alertsOwed.has(a.node)), ...[...alertsOwed.values()].filter((a) => a !== null)].sort((a, b) => a.at - b.at || (a.node < b.node ? -1 : 1)) : listAlerts.all(),
    alert: (node: string) => alertsOwed.has(node) ? alertsOwed.get(node) ?? undefined : oneAlert.get(node),
    setAlert: (a: Alert) => keepAlert(a.node, a),
    removeAlert: (node: string) => keepAlert(node, null),
    addAudit: (r: Pick<AuditRow, 'at' | 'who' | 'action' | 'target'>) => Number(insAudit.run(r.at, r.who, r.action, r.target).lastInsertRowid),
    endAudit: (id: number, result: string, target: string | null, detail: string | null) => void setAudit.run(result, target, detail, id),
    // Counts the entry on an equal one since `since`, when there is one.
    foldAudit(id: number, since: number) {
      const r = oneAudit.get(id), same = r && likeAudit.get(id, r.result, r.who, r.action, r.target, r.detail, since)
      if (same) { countAudit.run(r.at, same.id); delAudit.run(id) }
    },
    trimAudit: (refused: number, rest: number) => { trimRefused.run(refused); trimRest.run(rest) },
    audit: (limit: number) => listAudit.all(limit), // newest first
    auditBefore: (at: number, id: number, limit: number) => olderAudit.all(at, id, limit),
    saveSnapshot,
    // The same result again: only its time changes, no history row and no status change.
    touchSnapshot(node: string, checkId: string) {
      const l = loose.get(`${checkId}@${node}`)?.row
      if (l) return saveSnapshot(node, checkId, l.status, l.detail, l.ms)
      if (attempt(() => touch.run(now(), node, checkId))) return
      const row = ofNode.all(node).find((r) => r.check_id === checkId)
      if (row) keepLoose({ ...row, at: now() })
    },
    history: (node: string, limit: number) => recent.all(node, limit).reverse(), // oldest first
    snapshots: () => withLoose(q<Snapshot>('SELECT * FROM snapshots ORDER BY node, check_id').all()),
    nodeSnapshots: (node: string) => withLoose(ofNode.all(node), node),
    *statusChanges(node: string): Iterable<StatusChange> { // newest first, read as far as the caller goes
      yield* [...loose.values()].flatMap((l) => l.row.node === node && l.change ? [l.change] : []).sort((a, b) => b.at - a.at)
      yield* changes.iterate(node) as Iterable<unknown> as Iterable<StatusChange>
    },
    // The status each node was last announced with.
    announced: () => new Map(q<{ node: string; status: string }>('SELECT node, status FROM node_status').all().map((r) => [r.node, r.status])),
    setAnnounced: (node: string, status?: string) => void (status ? putStatus.run(node, status) : delStatus.run(node)),
    cacheGet: (key: string) => { const r = getCache.get(key); return r && { value: JSON.parse(r.value) as unknown, fetched_at: r.fetched_at } },
    cacheSet: (key: string, value: unknown) => void putCache.run(key, JSON.stringify(value), now()),
    kv: (plugin: string) => ({
      get: (key: string) => { const o = kvOwed.get(`${plugin}:${key}`); if (o) return o.value; const r = getKv.get(plugin, key); return r && (JSON.parse(r.value) as unknown) },
      set: (key: string, value: unknown) => { putKv.run(plugin, key, JSON.stringify(value)); kvOwed.delete(`${plugin}:${key}`) },
      delete: (key: string) => { delKv.run(plugin, key); kvOwed.delete(`${plugin}:${key}`) },
      // Never throws: what cannot be stored now is kept in memory until it can.
      keep: (key: string, value: unknown) => { const k = `${plugin}:${key}`; kvOwed.set(k, { plugin, key, value }); attempt(() => { putKv.run(plugin, key, JSON.stringify(value)); kvOwed.delete(k) }) },
    }),
    latestRev: latest,
    getRev: (rev: number) => getRev.get(rev),
    // Compare-and-set: the new rev is only written when `baseRev` is still the latest, so two racing writers cannot both win.
    storeRev(baseRev: number, yaml: string, source: string): number {
      db.exec('BEGIN IMMEDIATE')
      try {
        const l = latest()
        if (l !== baseRev) throw new DriftError(l)
        insRev.run(l + 1, now(), source, yaml)
        db.exec('COMMIT')
        return l + 1
      } catch (e) { undo(); throw e }
    },
    close: () => db.close(),
  }
}
export type Db = ReturnType<typeof openDb>
