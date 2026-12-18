/* Vortex — Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID), bağımlılıksız.
 *
 * Anahtarlar sunucu ortamındadır (VORTEX_VAPID_PUBLIC / VORTEX_VAPID_PRIVATE,
 * base64url). Tanımlı değilse bildirim sessizce atlanır; portal çalışmaya
 * devam eder. Uç nokta yalnız bilinen bildirim servislerine gider: istemcinin
 * verdiği adrese sunucudan istek atıldığı için başka adres kabul edilmez.
 */
import { createECDH, createCipheriv, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const b64uOku = (s) => Buffer.from(String(s), 'base64url');

const IZINLI = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

/** Abonelik uç noktası bilinen bir bildirim servisine mi gidiyor? */
export function ucNoktaGecerli(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && IZINLI.some((r) => r.test(u.hostname));
  } catch { return false; }
}

export const vapidAcik = () => process.env.VORTEX_VAPID_PUBLIC || null;

/**
 * RFC 8291 şifreleme. Test için gönderici anahtarı ve tuz verilebilir;
 * normalde her mesajda yenisi üretilir.
 */
export function sifrele(metin, p256dh, auth, { gondericiOzel = null, tuz = null } = {}) {
  const uaPublic = b64uOku(p256dh);
  const authSecret = b64uOku(auth);
  const ecdh = createECDH('prime256v1');
  if (gondericiOzel) ecdh.setPrivateKey(b64uOku(gondericiOzel)); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ortak = ecdh.computeSecret(uaPublic);
  const salt = tuz ? b64uOku(tuz) : randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ortak, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const govde = Buffer.concat([c.update(Buffer.concat([Buffer.from(metin), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, govde]);
}

/** VAPID yetki başlığı (ES256 JWT). */
export function vapidBasligi(endpoint, { genel, ozel, konu }) {
  const pub = b64uOku(genel);
  const anahtar = createPrivateKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', d: ozel, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
  const bas = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const yuk = b64u(JSON.stringify({ aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: konu }));
  const imza = sign('sha256', Buffer.from(`${bas}.${yuk}`), { key: anahtar, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${bas}.${yuk}.${b64u(imza)}, k=${genel}`;
}

/**
 * Bir aboneliğe bildirim yollar. Dönüş: { ok, kod, gecersiz } — gecersiz
 * true ise abonelik silinmeli (404/410: cihaz aboneliği bıraktı).
 */
export async function gonderPush(abone, veri) {
  const genel = process.env.VORTEX_VAPID_PUBLIC, ozel = process.env.VORTEX_VAPID_PRIVATE;
  if (!genel || !ozel) return { ok: false, kod: 0, gecersiz: false, hata: 'VAPID tanımsız' };
  if (!ucNoktaGecerli(abone.endpoint)) return { ok: false, kod: 0, gecersiz: true, hata: 'izinsiz uç nokta' };
  const konu = process.env.VORTEX_ADRES || 'https://vortex.invalid';
  try {
    const c = await fetch(abone.endpoint, {
      method: 'POST',
      headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        TTL: '86400', Urgency: 'high', Authorization: vapidBasligi(abone.endpoint, { genel, ozel, konu }) },
      body: sifrele(JSON.stringify(veri), abone.p256dh, abone.auth),
      signal: AbortSignal.timeout(15000),
    });
    return { ok: c.ok, kod: c.status, gecersiz: c.status === 404 || c.status === 410 };
  } catch (e) {
    return { ok: false, kod: 0, gecersiz: false, hata: e.message };
  }
}
