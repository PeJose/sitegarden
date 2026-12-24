import { createCipheriv, createECDH, createPrivateKey, ECDH, hkdfSync, randomBytes, sign, type KeyObject } from 'node:crypto'

// Web Push on node:crypto: message encryption (RFC 8291, aes128gcm of RFC 8188) and the server's identity (VAPID, RFC 8292). Keys and secrets are base64url, as browsers give them.
const CURVE = 'prime256v1', bytes = (s: string) => Buffer.from(s, 'base64url')
export const MAX_TEXT = 3993 // push services take 4096 bytes: the header is 86, the padding delimiter 1, the tag 16

export interface PushKeys { p256dh: string; auth: string }
export function keysValid({ p256dh, auth }: PushKeys) {
  try { return bytes(auth).length === 16 && bytes(p256dh).length === 65 && !!ECDH.convertKey(bytes(p256dh), CURVE) } catch { return false } // not a point on the curve
}

// `salt` and `own` are fixed only by the RFC's test vector: every message gets fresh ones.
export function encrypt(text: string, to: PushKeys, salt = randomBytes(16), own?: string): Buffer {
  const plain = Buffer.from(text), theirs = bytes(to.p256dh), ecdh = createECDH(CURVE)
  if (plain.length > MAX_TEXT) throw new Error(`message of ${plain.length} bytes is too long`)
  if (own) ecdh.setPrivateKey(bytes(own)); else ecdh.generateKeys()
  const mine = ecdh.getPublicKey()
  const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(theirs), bytes(to.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32))
  const derive = (info: string, length: number) => Buffer.from(hkdfSync('sha256', ikm, salt, `Content-Encoding: ${info}\0`, length))
  const c = createCipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12)), recordSize = Buffer.alloc(4)
  recordSize.writeUInt32BE(4096)
  return Buffer.concat([salt, recordSize, Buffer.from([mine.length]), mine, c.update(plain), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]) // 2: the last record
}

export interface Vapid { publicKey: string; key: KeyObject }
// `own` only in tests.
export function generateVapid(own?: string) {
  const e = createECDH(CURVE)
  if (own) e.setPrivateKey(bytes(own)); else e.generateKeys()
  return { publicKey: e.getPublicKey('base64url'), privateKey: Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32).toString('base64url') } // a leading zero byte is left out by getPrivateKey
}
// null when the two are not a pair of P-256 keys.
export function loadVapid(publicKey: string, privateKey: string): Vapid | null {
  try {
    const e = createECDH(CURVE), d = bytes(privateKey)
    e.setPrivateKey(d)
    const p = e.getPublicKey()
    if (d.length !== 32 || !p.equals(bytes(publicKey))) return null
    const jwk = { kty: 'EC', crv: 'P-256', d: d.toString('base64url'), x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33).toString('base64url') }
    return { publicKey: p.toString('base64url'), key: createPrivateKey({ key: jwk, format: 'jwk' }) }
  } catch { return null }
}
// The Authorization header for one push service: valid for 12 hours (24 is the most allowed) and for its origin only.
export function vapidHeader({ publicKey, key }: Vapid, endpoint: string, subject: string, now = Date.now()) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`
  return `vapid t=${head}.${sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}, k=${publicKey}`
}
