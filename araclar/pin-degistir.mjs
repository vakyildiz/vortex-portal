#!/usr/bin/env node
/* Vortex — kullanıcı PIN'i değiştirme.  Kullanım: node araclar/pin-degistir.mjs */
import { createInterface } from 'node:readline/promises';
import { db, pinHashle } from '../lib/db.mjs';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const d = db();
const kullanicilar = d.prepare('SELECT id,kod,ad,rol FROM kullanici ORDER BY id').all();

console.log('\n  Vortex — PIN değiştirme\n  ' + '─'.repeat(34));
kullanicilar.forEach((u, i) => console.log(`  ${i + 1}) ${u.ad}  [${u.kod}] — ${u.rol}`));

const secim = Number(await rl.question('\n  Kullanıcı numarası: '));
const u = kullanicilar[secim - 1];
if (!u) { console.log('  Geçersiz seçim.'); rl.close(); process.exit(1); }

const pin = (await rl.question(`  ${u.ad} için yeni PIN: `)).trim();
if (pin.length < 6) { console.log('  PIN en az 6 karakter olmalı.'); rl.close(); process.exit(1); }
const tekrar = (await rl.question('  Tekrar: ')).trim();
if (pin !== tekrar) { console.log('  PIN\'ler eşleşmedi.'); rl.close(); process.exit(1); }

d.prepare('UPDATE kullanici SET pin_hash=? WHERE id=?').run(pinHashle(pin), u.id);
console.log(`\n  ✓ ${u.ad} PIN'i güncellendi.\n`);
rl.close();
