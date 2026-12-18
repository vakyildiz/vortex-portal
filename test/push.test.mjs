/* Web Push şifrelemesi RFC 8291 Ek A örneğiyle birebir aynı çıkmalı;
   VAPID imzası doğrulanabilir olmalı; bilinmeyen uç noktaya gönderilmemeli. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { sifrele, vapidBasligi, ucNoktaGecerli } from '../lib/push.mjs';

test('P1 — RFC 8291 Ek A şifreleme örneği', () => {
  const govde = sifrele('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'BTBZMqHH6r4Tts7J_aSIgg',
    { gondericiOzel: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', tuz: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(govde.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('P2 — VAPID imzası açık anahtarla doğrulanır', () => {
  const e = createECDH('prime256v1'); e.generateKeys();
  const genel = e.getPublicKey().toString('base64url'), ozel = e.getPrivateKey().toString('base64url');
  const b = vapidBasligi('https://web.push.apple.com/abc', { genel, ozel, konu: 'https://ornek.test' });
  const [, jwt] = b.match(/^vapid t=([^,]+), k=/);
  const [h, p, s] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
  const pub = Buffer.from(genel, 'base64url');
  const anahtar = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256',
    x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key: anahtar, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
});

test('P3 — yalnız bilinen bildirim servisleri', () => {
  assert.ok(ucNoktaGecerli('https://web.push.apple.com/QAB'));
  assert.ok(ucNoktaGecerli('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(!ucNoktaGecerli('https://169.254.169.254/latest'));
  assert.ok(!ucNoktaGecerli('http://web.push.apple.com/x'));
  assert.ok(!ucNoktaGecerli('https://evil.example/push.apple.com'));
});
