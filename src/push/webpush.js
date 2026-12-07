import crypto from 'node:crypto';
import { config } from '../config.js';
import { db, getSetting, setSetting } from '../db.js';
import { toBeijing } from '../utils.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');

export function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const priv = privateKey.export({ format: 'jwk' });
  const publicRaw = Buffer.concat([Buffer.from([4]), fromB64u(pub.x), fromB64u(pub.y)]);
  const privateRaw = fromB64u(priv.d);
  return { publicKey: b64u(publicRaw), privateKey: b64u(privateRaw) };
}

function rawPublicFromJwk(jwk) {
  return Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]);
}

function parseVapidKeys(publicKey, privateKey) {
  const pubRaw = fromB64u(publicKey);
  const privRaw = fromB64u(privateKey);
  if (pubRaw.length !== 65 || pubRaw[0] !== 4) throw new Error('VAPID 公钥必须是 65 字节未压缩 P-256 点');
  if (privRaw.length !== 32) throw new Error('VAPID 私钥必须是 32 字节');
  const priv = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: b64u(privRaw),
      x: b64u(pubRaw.subarray(1, 33)),
      y: b64u(pubRaw.subarray(33, 65)),
    },
    format: 'jwk',
  });
  const derived = crypto.createPublicKey(priv).export({ format: 'jwk' });
  if (!rawPublicFromJwk(derived).equals(pubRaw)) throw new Error('VAPID 公私钥不匹配');
  return { publicKey, privateKey, publicRaw: pubRaw, privateKeyObject: priv };
}

export function vapidStatus() {
  const configured = Boolean(config.push.publicKey && config.push.privateKey);
  if (!configured) {
    return {
      enabled: false,
      publicKey: null,
      subject: config.push.subject,
      reason: '未配置 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY，后台推送已降级为页面通知',
    };
  }
  try {
    const keys = parseVapidKeys(config.push.publicKey, config.push.privateKey);
    return {
      enabled: true,
      publicKey: keys.publicKey,
      subject: config.push.subject,
      reason: null,
    };
  } catch (err) {
    return {
      enabled: false,
      publicKey: null,
      subject: config.push.subject,
      reason: `VAPID 密钥无效：${err.message}`,
    };
  }
}

export function buildVapidHeaders(endpoint, { publicKey, privateKey, subject = config.push.subject } = {}) {
  const keys = parseVapidKeys(publicKey, privateKey);
  const aud = new URL(endpoint).origin;
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(
    JSON.stringify({
      aud,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: subject,
    }),
  );
  const input = `${header}.${claims}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key: keys.privateKeyObject, dsaEncoding: 'ieee-p1363' });
  const jwt = `${input}.${b64u(sig)}`;
  return { Authorization: `vapid t=${jwt}, k=${publicKey}` };
}

function subscriberPublicKey(p256dh) {
  const raw = fromB64u(p256dh);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('订阅公钥 p256dh 必须是 65 字节未压缩 P-256 点');
  return crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: b64u(raw.subarray(1, 33)),
      y: b64u(raw.subarray(33, 65)),
    },
    format: 'jwk',
  });
}

function hkdf(ikm, salt, info, length) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));
}

/**
 * RFC8291 aes128gcm 载荷加密。返回完整请求体（含 16 字节 salt、4 字节 rs、1 字节 idlen、65 字节服务端公钥、密文）。
 */
export function encryptPayload(subscription, payload, { recordSize = 4096 } = {}) {
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;
  if (!p256dh || !auth) throw new Error('订阅缺少 p256dh / auth');
  const authSecret = fromB64u(auth);
  if (authSecret.length !== 16) throw new Error('订阅 auth 必须是 16 字节');
  const subscriberKey = subscriberPublicKey(p256dh);
  const eph = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ephJwk = eph.publicKey.export({ format: 'jwk' });
  const asPublic = rawPublicFromJwk(ephJwk);
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: subscriberKey });
  const prk = hkdf(
    shared,
    authSecret,
    Buffer.concat([Buffer.from('WebPush: info\0'), fromB64u(p256dh), asPublic]),
    32,
  );
  const salt = crypto.randomBytes(16);
  const cek = hkdf(prk, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(prk, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const plaintext = Buffer.concat([Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload)), Buffer.from([2])]);
  if (plaintext.length + 16 > recordSize) throw new Error('推送载荷超过单条记录上限');
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(recordSize, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);
  return {
    body: Buffer.concat([header, encrypted, tag]),
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(config.push.ttl || 86400),
      Urgency: 'normal',
    },
    salt,
    serverPublicKey: asPublic,
    recordSize,
  };
}

function maskedEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return `${u.protocol}//${u.host}/…`;
  } catch {
    return 'invalid';
  }
}

function normalizeSubscription(subscription) {
  if (!subscription || typeof subscription !== 'object') throw new Error('缺少 subscription');
  const endpoint = String(subscription.endpoint || '');
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    throw new Error('subscription.endpoint 不是合法 URL');
  }
  if (u.protocol !== 'https:') throw new Error('推送 endpoint 必须是 https');
  const p256dh = String(subscription.keys?.p256dh || '');
  const auth = String(subscription.keys?.auth || '');
  subscriberPublicKey(p256dh);
  if (fromB64u(auth).length !== 16) throw new Error('订阅 auth 必须是 16 字节');
  return { endpoint, p256dh, auth };
}

export function saveSubscription(subscription, userAgent = '') {
  const sub = normalizeSubscription(subscription);
  db.prepare(
    `INSERT INTO push_subscriptions(endpoint, p256dh, auth, user_agent, created_at, failures)
     VALUES(?, ?, ?, ?, ?, 0)
     ON CONFLICT(endpoint) DO UPDATE SET
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent`,
  ).run(sub.endpoint, sub.p256dh, sub.auth, String(userAgent || '').slice(0, 200), toBeijing());
  return { endpoint: maskedEndpoint(sub.endpoint), saved: true };
}

export function removeSubscription(endpoint) {
  return Number(db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(String(endpoint)).changes || 0);
}

export function listSubscriptions() {
  const rows = db
    .prepare('SELECT endpoint, user_agent, created_at, last_used_at, failures FROM push_subscriptions ORDER BY created_at DESC')
    .all();
  return rows.map((r) => ({
    endpoint: maskedEndpoint(r.endpoint),
    userAgent: r.user_agent,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    failures: r.failures,
  }));
}

function rawSubscriptions() {
  return db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all();
}

function markResult(endpoint, ok) {
  db.prepare(
    `UPDATE push_subscriptions SET last_used_at = ?, failures = CASE WHEN ? THEN 0 ELSE failures + 1 END WHERE endpoint = ?`,
  ).run(toBeijing(), ok ? 1 : 0, endpoint);
}

export async function sendPush(subscription, payload) {
  const status = vapidStatus();
  if (!status.enabled) return { ok: false, reason: status.reason, status: null };
  const sub = normalizeSubscription(subscription);
  const enc = encryptPayload(sub, JSON.stringify(payload));
  const vapid = buildVapidHeaders(sub.endpoint, {
    publicKey: config.push.publicKey,
    privateKey: config.push.privateKey,
    subject: config.push.subject,
  });
  let res;
  try {
    res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { ...enc.headers, ...vapid },
      body: enc.body,
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    markResult(sub.endpoint, false);
    return { ok: false, reason: err.message, status: null, endpoint: maskedEndpoint(sub.endpoint) };
  }
  const ok = res.ok;
  markResult(sub.endpoint, ok);
  if (res.status === 404 || res.status === 410) removeSubscription(sub.endpoint);
  return { ok, status: res.status, endpoint: maskedEndpoint(sub.endpoint), expired: res.status === 404 || res.status === 410 };
}

export async function sendPushToAll(payload) {
  const status = vapidStatus();
  if (!status.enabled) return { enabled: false, reason: status.reason, sent: 0, failed: 0, results: [] };
  const subs = rawSubscriptions();
  const results = [];
  for (const sub of subs) {
    results.push(await sendPush(sub, payload));
  }
  const sent = results.filter((r) => r.ok).length;
  const failed = results.length - sent;
  setSetting('push:lastSentAt', toBeijing());
  return { enabled: true, sent, failed, results };
}

export async function notifyAlertTriggers(triggered) {
  if (!triggered?.length) return { sent: 0, failed: 0, skipped: 'no-trigger' };
  if (!vapidStatus().enabled) return { sent: 0, failed: 0, skipped: 'vapid-not-configured' };
  const payload =
    triggered.length === 1
      ? {
          title: '理财提醒',
          body: `${triggered[0].name || triggered[0].code} ${triggered[0].type} ${triggered[0].threshold}，当前 ${triggered[0].price}`,
          url: '/#watch',
          tag: `alert-${triggered[0].id}`,
        }
      : {
          title: `${triggered.length} 条理财提醒触发`,
          body: triggered
            .slice(0, 3)
            .map((t) => `${t.name || t.code} ${t.type} ${t.threshold}（${t.price}）`)
            .join('；'),
          url: '/#watch',
          tag: 'alerts',
        };
  return sendPushToAll(payload);
}

export function pushStatus() {
  const v = vapidStatus();
  let subscriptions = 0;
  try {
    subscriptions = db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions').get().c;
  } catch {
    subscriptions = 0;
  }
  return {
    ...v,
    ttl: config.push.ttl,
    subscriptions,
    lastSentAt: getSetting('push:lastSentAt', null),
  };
}
