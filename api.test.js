'use strict';
const os = require('os'), fs = require('fs'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hr-test-'));
const test = require('node:test'); const assert = require('node:assert/strict');
const { server, db } = require('../server.js');
const { hashPassword } = require('../lib/auth');
let base; let cookie = '';
test.before(async () => { await new Promise((r) => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(() => { server.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const call = async (m, p, body, opts = {}) => {
  const headers = { 'x-requested-with': 'fetch', ...(cookie && !opts.anon ? { cookie } : {}) };
  let b; if (opts.raw) b = opts.raw; else if (body !== undefined) { headers['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + p, { method: m, headers, body: b }); const sc = r.headers.get('set-cookie'); if (sc && opts.keep !== false && p.endsWith('/login') && r.ok) cookie = sc.split(';')[0];
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j, headers: r.headers };
};
const tomorrow = () => { const d = new Date(Date.now() + 864e5 + 5.5 * 36e5); return d.toISOString().slice(0, 10); };
let n = 0;
const good = (o = {}) => ({ idempotency_key: 'key-' + (++n) + '-0123456789abcdef', name: 'Asha Patil', phone: '98765 43210', service_id: 1, date: tomorrow(), time: '10:30', city: 'Latur', area: 'Gandhi Chowk', service_type: 'Home Service', address: 'Flat 4, Sunrise Apartments, Latur', landmark: 'Near temple', message: 'Hi', ...o });

test('public data seeded, no fake bookings or stats', async () => {
  const r = await call('GET', '/api/public'); assert.equal(r.status, 200);
  assert.equal(r.body.services.length, 7); assert.equal(r.body.gallery.length, 12); assert.ok(r.body.gallery.every((g) => g.is_sample === 1));
  assert.equal(db.prepare('SELECT COUNT(*) c FROM bookings').get().c, 0);
  assert.equal(r.body.settings.phone, ''); assert.equal(JSON.stringify(r.body).includes('Priya'), false);
  assert.ok(r.body.packages.every((p) => p.price_text === ''));
});
test('booking validation', async () => {
  let r = await call('POST', '/api/bookings', good({ phone: '12345' })); assert.equal(r.status, 422); assert.ok(r.body.errors.phone);
  r = await call('POST', '/api/bookings', good({ date: '2020-01-01' })); assert.ok(r.body.errors.date);
  r = await call('POST', '/api/bookings', good({ city: 'Other' })); assert.ok(r.body.errors.other_city);
  r = await call('POST', '/api/bookings', good({ address: '', landmark: '' })); assert.ok(r.body.errors.address && r.body.errors.landmark);
  r = await call('POST', '/api/bookings', good({ service_id: 999 })); assert.ok(r.body.errors.service_id);
  r = await call('POST', '/api/bookings', good({ time: '03:00' })); assert.ok(r.body.errors.time);
  r = await call('POST', '/api/bookings', good({ idempotency_key: 'x' })); assert.equal(r.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM bookings').get().c, 0);
});
test('CSRF guard', async () => {
  const r = await fetch(base + '/api/bookings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); assert.equal(r.status, 403);
  const r2 = await fetch(base + '/api/bookings', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch', origin: 'https://evil.example' }, body: '{}' }); assert.equal(r2.status, 403);
});
test('booking saved as New, GPS only when shared, duplicates prevented', async () => {
  const a = good(); let r = await call('POST', '/api/bookings', a); assert.equal(r.status, 201); assert.equal(r.body.status, 'New'); assert.match(r.body.booking_code, /^HR-[0-9A-F]{8}$/);
  let row = db.prepare('SELECT * FROM bookings WHERE booking_code=?').get(r.body.booking_code); assert.equal(row.phone, '+919876543210'); assert.equal(row.latitude, null);
  r = await call('POST', '/api/bookings', a); assert.equal(r.status, 200); assert.equal(r.body.duplicate, true);                 // same key
  r = await call('POST', '/api/bookings', good({ phone: '9876543210' })); assert.equal(r.body.duplicate, true);                      // same details, new key
  assert.equal(db.prepare('SELECT COUNT(*) c FROM bookings').get().c, 1);
  r = await call('POST', '/api/bookings', good({ name: 'Meera', phone: '9123456780', latitude: 18.4, longitude: 76.56, share_location: true })); row = db.prepare('SELECT * FROM bookings WHERE id=?').get(db.prepare('SELECT MAX(id) m FROM bookings').get().m); assert.equal(row.latitude, 18.4);
  r = await call('POST', '/api/bookings', good({ name: 'Nina', phone: '9000000001', latitude: 18.4, longitude: 76.5 })); row = db.prepare("SELECT * FROM bookings WHERE customer_name='Nina'").get(); assert.equal(row.latitude, null);   // coords ignored without consent flag
  r = await call('POST', '/api/bookings', good({ name: 'Studio Sam', phone: '9000000002', service_type: 'Studio Appointment', address: '', landmark: '', city: 'Other', other_city: 'Nilanga' })); assert.equal(r.status, 201);
  r = await call('POST', '/api/bookings', good({ name: 'Bot', phone: '9000000003', website: 'spam.com' })); assert.equal(r.status, 201); assert.equal(db.prepare("SELECT COUNT(*) c FROM bookings WHERE customer_name='Bot'").get().c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM notification_log').get().c, 0); // notifications disabled by default
});
test('admin routes are protected', async () => {
  for (const p of ['/api/admin/bookings', '/api/admin/settings', '/api/admin/services', '/api/admin/gallery', '/api/admin/me']) assert.equal((await call('GET', p, undefined, { anon: true })).status, 401, p);
  assert.equal((await call('POST', '/api/admin/upload', undefined, { anon: true, raw: Buffer.alloc(20) })).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { email: 'a@b.co', password: 'nope' })).status, 401);
});
test('admin login, bookings management', async () => {
  db.prepare("INSERT INTO admins(email,name,password_hash,role) VALUES('owner@test.example','Owner',?, 'owner')").run(hashPassword('Correct-horse-9'));
  assert.equal((await call('POST', '/api/admin/login', { email: 'owner@test.example', password: 'wrong' })).status, 401);
  const l = await call('POST', '/api/admin/login', { email: 'owner@test.example', password: 'Correct-horse-9' }); assert.equal(l.status, 200); assert.match(l.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  let r = await call('GET', '/api/admin/bookings'); assert.equal(r.body.total, 4); assert.equal(r.body.counts.New, 4);
  r = await call('GET', '/api/admin/bookings?q=Meera'); assert.equal(r.body.total, 1);
  r = await call('GET', '/api/admin/bookings?q=9123456780'); assert.equal(r.body.total, 1);
  r = await call('GET', '/api/admin/bookings?q=' + encodeURIComponent("'; DROP TABLE bookings;--")); assert.equal(r.body.total, 0);
  r = await call('GET', '/api/admin/bookings?service=1&status=New'); assert.equal(r.body.total, 4);
  r = await call('GET', '/api/admin/bookings?from=2099-01-01'); assert.equal(r.body.total, 0);
  const id = (await call('GET', '/api/admin/bookings?q=Meera')).body.bookings[0].id;
  r = await call('PATCH', '/api/admin/bookings/' + id, { status: 'Confirmed' }); assert.equal(r.body.booking.status, 'Confirmed');
  assert.equal((await call('PATCH', '/api/admin/bookings/' + id, { status: 'Hacked' })).status, 422);
  r = await call('GET', '/api/admin/bookings?status=Confirmed'); assert.equal(r.body.total, 1);
  r = await call('GET', '/api/admin/bookings/' + id); assert.equal(r.body.booking.latitude, 18.4);
});
test('settings, services, packages, gallery management', async () => {
  let r = await call('PUT', '/api/admin/settings', { phone: 'abc' }); assert.equal(r.status, 422);
  r = await call('PUT', '/api/admin/settings', { whatsapp: '9876543210', email: 'Hello@Example.com', instagram: 'https://instagram.com/henna.royale/', studio_address: 'Test lane' }); assert.equal(r.status, 200);
  r = await call('GET', '/api/public'); assert.equal(r.body.settings.whatsapp, '+919876543210'); assert.equal(r.body.settings.instagram, 'henna.royale'); assert.equal(r.body.settings.email, 'hello@example.com');
  const html = await (await fetch(base + '/')).text(); assert.ok(html.includes('"telephone"') === false && html.includes('hello@example.com') && html.includes('henna.royale')); assert.ok(!html.includes('{{'));
  r = await call('POST', '/api/admin/services', { name: 'Test Service', description: 'd' }); assert.equal(r.status, 201); const sid = r.body.service.id;
  r = await call('PUT', '/api/admin/services/' + sid, { is_active: false }); assert.equal(r.body.service.is_active, 0);
  assert.equal((await call('GET', '/api/public')).body.services.length, 7);
  assert.equal((await call('PUT', '/api/admin/services/' + sid, { image_url: 'javascript:alert(1)' })).status, 422);
  assert.equal((await call('DELETE', '/api/admin/services/' + sid)).status, 200);
  r = await call('POST', '/api/admin/packages', { name: 'Gold', price_text: '₹ 1,000', features: ['a', 'b', ''] }); assert.equal(r.status, 201); assert.deepEqual(r.body.package.features, ['a', 'b']);
  assert.equal((await call('GET', '/api/public')).body.packages.length, 4);
  assert.equal((await call('DELETE', '/api/admin/packages/' + r.body.package.id)).status, 200);
  // uploads
  assert.equal((await call('POST', '/api/admin/upload', undefined, { raw: Buffer.from('<script>alert(1)</script>'.padEnd(40)) })).status, 415);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  r = await call('POST', '/api/admin/upload', undefined, { raw: png }); assert.equal(r.status, 201); const url = r.body.url;
  assert.equal((await fetch(base + url)).status, 200);
  r = await call('POST', '/api/admin/gallery', { category: 'Bridal', image_url: url, alt_text: 'Bridal hands' }); assert.equal(r.status, 201);
  assert.equal((await call('POST', '/api/admin/gallery', { category: 'Bridal', image_url: '/img/x.svg' })).status, 422);
  assert.equal((await call('DELETE', '/api/admin/gallery/' + r.body.image.id)).status, 200);
  await new Promise((r2) => setTimeout(r2, 100)); assert.equal((await fetch(base + url)).status, 404);
  assert.equal((await fetch(base + '/uploads/../server.js')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/server.js')).status, 404);
});
test('static pages, SEO and security headers', async () => {
  const r = await fetch(base + '/'); const h = await r.text();
  assert.ok(/<title>.*Latur.*HENNA ROYALE/.test(h)); assert.ok(h.includes('og:image')); assert.ok(r.headers.get('content-security-policy').includes("script-src 'self'"));
  assert.equal((await fetch(base + '/admin')).status, 200); assert.equal((await fetch(base + '/robots.txt')).status, 200); assert.equal((await fetch(base + '/sitemap.xml')).status, 200);
  assert.equal((await fetch(base + '/nope')).status, 404);
  const ld = JSON.parse(h.match(/ld\+json">(.*?)<\/script>/s)[1]); assert.equal(ld.address, undefined);
});
test('login lockout and logout', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/api/admin/login', { email: 'victim@test.example', password: 'bad' + i }, { anon: true });
  assert.equal((await call('POST', '/api/admin/login', { email: 'victim@test.example', password: 'bad' }, { anon: true })).status, 429);
  assert.equal((await call('POST', '/api/admin/logout', {})).status, 200);
  assert.equal((await call('GET', '/api/admin/me')).status, 401);
});
