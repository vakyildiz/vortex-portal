/**
 * PIN saklama. Eski kayıtlar tuzsuz sha256, yenileri tuzlu scrypt. Buradaki
 * asıl mesele geçiş: eski biçim doğrulanmaya devam etmezse herkes kilitli
 * kalır, yeni biçim yazılmazsa da düzeltme hiç uygulanmamış olur.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha, pinHashle, pinDogru, pinEskiBicim } from '../lib/db.mjs';

test('yeni hash s2$ biçiminde yazılır ve doğrulanır', () => {
  const h = pinHashle('123456');
  assert.ok(h.startsWith('s2$'), 'biçim öneki yok');
  assert.equal(h.split('$').length, 3);
  assert.ok(pinDogru('123456', h));
});

test('yanlış PIN reddedilir', () => {
  const h = pinHashle('123456');
  assert.equal(pinDogru('123457', h), false);
  assert.equal(pinDogru('', h), false);
  assert.equal(pinDogru('12345', h), false);
});

test('aynı PIN iki kez hashlenince farklı çıkar (tuz çalışıyor)', () => {
  assert.notEqual(pinHashle('123456'), pinHashle('123456'));
});

test('eski tuzsuz sha256 hash hâlâ doğrulanır', () => {
  const eski = createHash('sha256').update('1234', 'utf8').digest('hex');
  assert.equal(eski, sha('1234'));
  assert.ok(pinDogru('1234', eski), 'eski kullanıcı kilitli kalıyor');
  assert.equal(pinDogru('9999', eski), false);
});

test('biçim ayrımı doğru', () => {
  assert.equal(pinEskiBicim(sha('1234')), true);
  assert.equal(pinEskiBicim(pinHashle('123456')), false);
});

test('boş ve bozuk kayıt hiçbir PIN ile açılmaz', () => {
  for (const bozuk of [null, undefined, '', 's2$', 's2$tuz', 's2$tuz$', 's2$tuz$zzz']) {
    assert.equal(pinDogru('123456', bozuk), false, `bozuk kayıt kabul edildi: ${bozuk}`);
  }
});
