import type { AuditRow, Db } from './db'

export type Outcome = 'asked' | 'done' | 'refused' | 'failed' | 'unknown' // asked: the server stopped before there was a result; unknown: the answer of the other side got lost
export interface Entry { who: string; action: string; target: string; result: Outcome; detail?: string | null }
const HOUR = 3_600_000
export const LIMITS = { refused: 500, rest: 2000 } // apart, so that refused attempts cannot push out what was really done

const short = (v: string, max: number) => { const t = v.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t }
// Who did what, when, to what, with what result. An entry is written before its action starts, and gets its result afterwards.
export function createAudit({ db, redact = (s) => s, now = Date.now }: { db: Db; redact?: (s: string) => string; now?: () => number }) {
  const text = (v: string, max: number) => short(redact(v), max)
  return {
    begin: (who: string, action: string, target = '') => db.addAudit({ at: now(), who: text(who, 100), action: text(action, 40), target: text(target, 200) }),
    end(id: number, result: Outcome, target?: string, detail?: string | null) {
      db.endAudit(id, result, target === undefined ? null : text(target, 200), detail ? text(detail, 200) : null)
      if (result === 'refused') db.foldAudit(id, now() - HOUR) // the same refusal again only counts up
      db.trimAudit(LIMITS.refused, LIMITS.rest)
    },
    list: (limit = 50): AuditRow[] => db.audit(limit),
  }
}
export type Audit = ReturnType<typeof createAudit>
