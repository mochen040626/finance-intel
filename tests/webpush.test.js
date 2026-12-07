import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildVapidHeaders, encryptPayload, generateVapidKeys, vapidStatus } from '../src/push/webpush.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');

function rawPublicFromJwk(jwk) {
  return Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]);
}

function hkdf(ikm, salt, info, length) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));
}

test('VAPID JWT 使用 ES256 且 aud 指向推送服务 origin', () => {
  const keys = generateVapidKeys();
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
  const headers = buildVapidHeaders(endpoint, { ...keys, subject: 'mailto:test@example.com' });
  const m = headers.Authorization.match(/^vapid t=(.+), k=(.+)$/);
  assert.ok(m, headers.Authorization);
  const jwt = m[1];
  const [headerPart, claimsPart, sigPart] = jwt.split('.');
  const header = JSON.parse(fromB64u(headerPart).toString());
  const claims = JSON.parse(fromB64u(claimsPart).toString());
  assert.equal(header.alg, 'ES256');
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:test@example.com');
  assert.ok(claims.exp > Date.now() / 1000);
  const pubRaw = fromB64u(keys.publicKey);
  const pub = crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: b64u(pubRaw.subarray(1, 33)),
      y: b64u(pubRaw.subarray(33, 65)),
    },
    format: 'jwk',
  });
  const ok = crypto.verify(
    'sha256',
    Buffer.from(`${headerPart}.${claimsPart}`),
    { key: pub, dsaEncoding: 'ieee-p1363' },
    fromB64u(sigPart),
  );
  assert.equal(ok, true);
});

test('RFC8291 aes128gcm 载荷可被订阅私钥解密', () => {
  const ua = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const uaRaw = rawPublicFromJwk(ua.publicKey.export({ format: 'jwk' }));
  const auth = crypto.randomBytes(16);
  const payload = JSON.stringify({ title: '测试提醒', body: '价格触发', url: '/#watch' });
  const subscription = { endpoint: 'https://push.example.test/x', keys: { p256dh: b64u(uaRaw), auth: b64u(auth) } };
  const enc = encryptPayload(subscription, payload);
  assert.equal(enc.headers['Content-Encoding'], 'aes128gcm');
  const body = enc.body;
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body.readUInt8(20);
  const serverPubRaw = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  assert.equal(rs, 4096);
  assert.equal(idlen, 65);
  const serverPub = crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: b64u(serverPubRaw.subarray(1, 33)),
      y: b64u(serverPubRaw.subarray(33, 65)),
    },
    format: 'jwk',
  });
  const shared = crypto.diffieHellman({ privateKey: ua.privateKey, publicKey: serverPub });
  const prk = hkdf(shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaRaw, serverPubRaw]), 32);
  const cek = hkdf(prk, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(prk, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  assert.equal(plain[plain.length - 1], 2);
  assert.equal(plain.subarray(0, plain.length - 1).toString(), payload);
});

test('非法订阅与超大载荷显式报错', () => {
  assert.throws(() => encryptPayload({ keys: {} }, 'x'), /缺少 p256dh/);
  const ua = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const uaRaw = rawPublicFromJwk(ua.publicKey.export({ format: 'jwk' }));
  const subscription = { keys: { p256dh: b64u(uaRaw), auth: b64u(crypto.randomBytes(16)) } };
  assert.throws(() => encryptPayload(subscription, 'x'.repeat(5000)), /超过单条记录上限/);
});

test('未配置 VAPID 时显式降级', () => {
  const status = vapidStatus();
  assert.equal(typeof status.enabled, 'boolean');
  if (!process.env.VAPID_PUBLIC_KEY && !process.env.VAPID_PRIVATE_KEY) {
    assert.equal(status.enabled, false);
    assert.ok(status.reason.includes('未配置'));
  }
});
