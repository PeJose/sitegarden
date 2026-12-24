import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { encrypt, generateVapid, keysValid, loadVapid, MAX_TEXT, vapidHeader } from './webpush'

const b = (s: string) => Buffer.from(s, 'base64url')
const rfc = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }

test('encryption matches the example of RFC 8291, section 5', () => {
  const body = encrypt('When I grow up, I want to be a watermelon', rfc, b('DGv6ra1nlYgDCS1FRnbzlw'), 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw')
  assert.equal(body.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

test('a message with random keys decrypts on the device; two of the same text differ; the longest fits 4096 bytes', () => {
  const ua = createECDH('prime256v1'), auth = Buffer.alloc(16, 7)
  ua.generateKeys()
  const to = { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') }
  const open = (m: Buffer) => {
    const salt = m.subarray(0, 16), as = m.subarray(21, 86), data = m.subarray(86)
    const ikm = Buffer.from(hkdfSync('sha256', ua.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32))
    const d = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)))
    d.setAuthTag(data.subarray(-16))
    return Buffer.concat([d.update(data.subarray(0, -16)), d.final()])
  }
  assert.deepEqual(open(encrypt('zażółć', to)), Buffer.concat([Buffer.from('zażółć'), Buffer.from([2])]))
  assert.notDeepEqual(encrypt('x', to), encrypt('x', to))
  assert.equal(encrypt('x'.repeat(MAX_TEXT), to).length, 4096)
  assert.throws(() => encrypt('x'.repeat(MAX_TEXT + 1), to), /too long/)
})

test('device keys must be a point on the curve and a 16 byte secret', () => {
  assert.ok(keysValid(rfc))
  for (const bad of [{ ...rfc, auth: 'AAAA' }, { ...rfc, p256dh: 'AAAA' }, { ...rfc, p256dh: Buffer.alloc(65, 4).toString('base64url') }, { p256dh: '', auth: '' }]) assert.ok(!keysValid(bad), JSON.stringify(bad))
})

test('the VAPID header is an ES256 token for the origin of the push service, signed by the key it names', () => {
  const made = generateVapid(), v = loadVapid(made.publicKey, made.privateKey)!, now = 1_800_000_000_000
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(vapidHeader(v, 'https://push.example/secret/path', 'https://sg.example', now))!
  assert.deepEqual(JSON.parse(b(m[1]).toString()), { typ: 'JWT', alg: 'ES256' })
  assert.deepEqual(JSON.parse(b(m[2]).toString()), { aud: 'https://push.example', exp: now / 1000 + 43_200, sub: 'https://sg.example' })
  assert.deepEqual([m[4], b(m[4]).length, b(m[3]).length], [made.publicKey, 65, 64])
  const p = b(m[4]), key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33).toString('base64url') }, format: 'jwk' })
  assert.ok(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, b(m[3])))
})

test('a private key that starts with a zero byte keeps its 32 bytes', () => {
  const own = Buffer.alloc(32, 9)
  own[0] = 0
  const v = generateVapid(own.toString('base64url'))
  assert.equal(v.privateKey, own.toString('base64url'))
  assert.ok(loadVapid(v.publicKey, v.privateKey))
})

test('VAPID keys that are not a pair are refused', () => {
  const a = generateVapid(), c = generateVapid()
  for (const [pub, priv] of [[a.publicKey, c.privateKey], ['', ''], [a.publicKey, ''], [a.publicKey, 'nonsense'], ['nonsense', a.privateKey]]) assert.equal(loadVapid(pub, priv), null)
})
