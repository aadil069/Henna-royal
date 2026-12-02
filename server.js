'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// Optional .env loader (no dependency). Real environment variables win.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env */ }

const dbm = require('./lib/db');
const { hashPassword, verifyPassword, passwordProblem, sha256, DUMMY } = require('./lib/auth');
const V = require('./lib/validate');
const { notifyBooking, integrationStatus } = require('./lib/notify');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PUBLIC = path.join(__dirname, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const db = dbm.open(DATA_DIR);

// Optional first-boot owner admin from environment (never a default password).
(function bootstrapAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(); const pw = process.env.ADMIN_PASSWORD || '';
  if (!email || !pw) return;
  if (db.prepare('SELECT COUNT(*) c FROM admins').get().c > 0) return;
  const problem = passwordProblem(pw);
  if (problem || !V.isEmail(email)) { console.warn('ADMIN_EMAIL/ADMIN_PASSWORD ignored:', problem || 'invalid email'); return; }
  db.prepare("INSERT INTO admins(email,name,password_hash,role) VALUES(?,?,?, 'owner')").run(email, 'Owner', hashPassword(pw));
  console.log('Owner admin created from environment for', email, '– remove ADMIN_PASSWORD from the environment now.');
})();

/* ---------- helpers ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json' };
const COMPRESSIBLE = /^(text\/|application\/(json|xml|javascript)|image\/svg)/;
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://*.openstreetmap.org; frame-src https://www.openstreetmap.org; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};
const clientIp = (req) => (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';
const isSecure = (req) => TRUST_PROXY ? req.headers['x-forwarded-proto'] === 'https' : false;

function send(req, res, status, body, headers = {}) {
  const h = { ...SEC_HEADERS, ...headers };
  const type = h['Content-Type'] || '';
  if (body.length > 1024 && COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
  h['Content-Length'] = body.length;
  res.writeHead(status, h); res.end(req.method === 'HEAD' ? undefined : body);
}
const json = (req, res, status, obj) => send(req, res, status, Buffer.from(JSON.stringify(obj)), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit = 64 * 1024) {
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Expected JSON.');
  try { const o = JSON.parse((await readBody(req, limit)).toString('utf8') || '{}'); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch (e) { if (e instanceof HttpError) throw e; }
  throw new HttpError(400, 'Invalid request body.');
}
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now(); const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return false; }
  arr.push(now); buckets.set(key, arr); return true;
}
setInterval(() => { const now = Date.now(); for (const [k, a] of buckets) if (!a.some((t) => now - t < 3600e3)) buckets.delete(k); }, 600e3).unref();

const parseCookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split(/=(.*)/s).slice(0, 2)).filter((p) => p[0]));
function getAdmin(req) {
  const tok = parseCookies(req).hr_admin; if (!tok || !/^[a-f0-9]{64}$/.test(tok)) return null;
  const row = db.prepare("SELECT a.id,a.email,a.name,a.role FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')").get(sha256(tok));
  return row || null;
}
const cookie = (req, value, maxAge) => `hr_admin=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${isSecure(req) || process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;

const siteUrl = (req) => {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const host = String(req.headers.host || 'localhost').replace(/[^a-z0-9.\-:]/gi, '');
  return `${isSecure(req) ? 'https' : 'http'}://${host}`;
};
const toBool = (v) => (v ? 1 : 0);
const cleanStr = V.clean;
const igUser = (s) => { const m = String(s || '').trim().match(/(?:instagram\.com\/)?@?([A-Za-z0-9._]{1,30})\/?(?:\?.*)?$/); return m ? m[1] : ''; };
const publicSettings = () => { const s = dbm.getSettings(db); return Object.fromEntries(dbm.PUBLIC_SETTINGS.map((k) => [k, s[k] || ''])); };

/* ---------- public API ---------- */
const routes = [];
const route = (method, pattern, handler, admin = false) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:id/g, '(\\d+)') + '$'), handler, admin });

route('GET', '/api/public', (req, res) => {
  json(req, res, 200, {
    settings: publicSettings(),
    services: db.prepare('SELECT id,slug,name,description,image_url FROM services WHERE is_active=1 ORDER BY sort_order,id').all(),
    packages: db.prepare('SELECT id,name,description,price_text,features,is_featured FROM packages WHERE is_active=1 ORDER BY sort_order,id').all().map((p) => ({ ...p, features: safeArr(p.features) })),
    gallery: db.prepare('SELECT id,category,image_url,alt_text,is_sample FROM gallery_images ORDER BY sort_order,id').all(),
    timeSlots: V.SLOTS, today: V.todayIST(),
  });
});

route('POST', '/api/bookings', async (req, res) => {
  const ip = clientIp(req);
  if (!rateLimit('book:' + ip, 25, 3600e3)) throw new HttpError(429, 'Too many requests. Please try again later or contact us directly.');
  const body = await readJson(req);
  if (body.website) return json(req, res, 201, { ok: true, booking_code: 'HR-RECEIVED', status: 'New' }); // honeypot: pretend success, store nothing
  const key = typeof body.idempotency_key === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(body.idempotency_key) ? body.idempotency_key : null;
  if (!key) throw new HttpError(400, 'Invalid request. Please refresh the page and try again.');
  const existing = db.prepare('SELECT booking_code,status FROM bookings WHERE idempotency_key=?').get(key);
  if (existing) return json(req, res, 200, { ok: true, duplicate: true, booking_code: existing.booking_code, status: existing.status });

  const services = db.prepare('SELECT id,name FROM services WHERE is_active=1').all();
  const { errors, value: v } = V.validateBooking(body, services);
  if (Object.keys(errors).length) throw new HttpError(422, 'Please correct the highlighted fields.', { errors });

  const dup = db.prepare("SELECT booking_code,status FROM bookings WHERE phone=? AND appointment_date=? AND appointment_time=? AND service_id=? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 minutes')").get(v.phone, v.date, v.time, v.service_id);
  if (dup) return json(req, res, 200, { ok: true, duplicate: true, booking_code: dup.booking_code, status: dup.status });

  const code = 'HR-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const r = db.prepare(`INSERT INTO bookings(booking_code,idempotency_key,customer_name,phone,service_id,service_name,appointment_date,appointment_time,city,other_city,area,service_type,address,landmark,latitude,longitude,message,status)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'New')`).run(code, key, v.name, v.phone, v.service_id, v.service_name, v.date, v.time, v.city, v.other_city, v.area, v.service_type, v.address, v.landmark, v.latitude, v.longitude, v.message);
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(r.lastInsertRowid);
  notifyBooking(db, booking, dbm.getSettings(db)).catch((e) => console.error('notify error', e.message)); // fire-and-forget
  json(req, res, 201, { ok: true, booking_code: code, status: 'New' });
});

/* ---------- admin auth ---------- */
route('POST', '/api/admin/login', async (req, res) => {
  const body = await readJson(req, 4096);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 200); const pw = String(body.password || '').slice(0, 200);
  const rlKey = 'login:' + clientIp(req) + ':' + email;
  if (!rateLimit('loginip:' + clientIp(req), 30, 900e3) || (buckets.get(rlKey) || []).filter((t) => Date.now() - t < 900e3).length >= 5) throw new HttpError(429, 'Too many login attempts. Please wait 15 minutes.');
  const admin = db.prepare('SELECT * FROM admins WHERE email=?').get(email);
  const ok = verifyPassword(pw, admin ? admin.password_hash : DUMMY) && admin;
  if (!ok) { rateLimit(rlKey, 1e9, 900e3); throw new HttpError(401, 'Incorrect email or password.'); }
  buckets.delete(rlKey);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare("DELETE FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
  db.prepare("INSERT INTO sessions(token_hash,admin_id,expires_at) VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now','+7 days'))").run(sha256(token), admin.id);
  db.prepare("UPDATE admins SET last_login_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").run(admin.id);
  res.setHeader('Set-Cookie', cookie(req, token, 7 * 86400));
  json(req, res, 200, { ok: true, admin: { email: admin.email, name: admin.name, role: admin.role } });
});
route('POST', '/api/admin/logout', (req, res, ctx) => {
  const tok = parseCookies(req).hr_admin; if (tok) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(tok));
  res.setHeader('Set-Cookie', cookie(req, '', 0)); json(req, res, 200, { ok: true });
});
route('GET', '/api/admin/me', (req, res, ctx) => json(req, res, 200, { admin: ctx.admin }), true);
route('POST', '/api/admin/password', async (req, res, ctx) => {
  const b = await readJson(req, 4096);
  const row = db.prepare('SELECT password_hash FROM admins WHERE id=?').get(ctx.admin.id);
  if (!verifyPassword(String(b.current || ''), row.password_hash)) throw new HttpError(403, 'Current password is incorrect.');
  const problem = passwordProblem(b.next); if (problem) throw new HttpError(422, problem);
  db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(hashPassword(b.next), ctx.admin.id);
  const tok = parseCookies(req).hr_admin;
  db.prepare('DELETE FROM sessions WHERE admin_id=? AND token_hash<>?').run(ctx.admin.id, sha256(tok));
  json(req, res, 200, { ok: true });
}, true);

/* ---------- admin: bookings ---------- */
route('GET', '/api/admin/bookings', (req, res, ctx) => {
  const q = ctx.url.searchParams; const where = []; const p = [];
  const st = q.get('status'); if (st && V.STATUSES.includes(st)) { where.push('status=?'); p.push(st); }
  const sv = q.get('service'); if (sv && /^\d+$/.test(sv)) { where.push('service_id=?'); p.push(Number(sv)); }
  const from = q.get('from'); if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('appointment_date>=?'); p.push(from); }
  const to = q.get('to'); if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('appointment_date<=?'); p.push(to); }
  const s = cleanStr(q.get('q'), 80);
  if (s) { const like = '%' + s.replace(/[%_\\]/g, '\\$&') + '%'; const digits = s.replace(/\D/g, ''); where.push("(customer_name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR booking_code LIKE ? ESCAPE '\\')"); p.push(like, digits.length >= 3 ? '%' + digits + '%' : like, like); }
  const W = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 50)); const page = Math.max(1, Number(q.get('page')) || 1);
  const total = db.prepare(`SELECT COUNT(*) c FROM bookings ${W}`).get(...p).c;
  const rows = db.prepare(`SELECT * FROM bookings ${W} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...p, limit, (page - 1) * limit);
  const counts = Object.fromEntries(V.STATUSES.map((x) => [x, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM bookings GROUP BY status').all()) counts[r.status] = r.c;
  json(req, res, 200, { bookings: rows, total, page, limit, counts });
}, true);
route('GET', '/api/admin/bookings/:id', (req, res, ctx) => {
  const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(ctx.m[1]); if (!b) throw new HttpError(404, 'Booking not found.');
  json(req, res, 200, { booking: b, notifications: db.prepare('SELECT channel,recipient,status,detail,created_at FROM notification_log WHERE booking_id=? ORDER BY id').all(b.id) });
}, true);
route('PATCH', '/api/admin/bookings/:id', async (req, res, ctx) => {
  const b = await readJson(req); const cur = db.prepare('SELECT * FROM bookings WHERE id=?').get(ctx.m[1]); if (!cur) throw new HttpError(404, 'Booking not found.');
  const status = b.status === undefined ? cur.status : b.status; if (!V.STATUSES.includes(status)) throw new HttpError(422, 'Invalid status.');
  const notes = b.admin_notes === undefined ? cur.admin_notes : cleanStr(b.admin_notes, 1000);
  db.prepare("UPDATE bookings SET status=?, admin_notes=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").run(status, notes, cur.id);
  json(req, res, 200, { booking: db.prepare('SELECT * FROM bookings WHERE id=?').get(cur.id) });
}, true);

/* ---------- admin: services / packages ---------- */
const safeArr = (s) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };
const imgUrlOk = (u) => /^\/(img|uploads)\/[A-Za-z0-9._-]+$/.test(u) || /^https:\/\/[^\s"'<>]+$/.test(u);

route('GET', '/api/admin/services', (req, res) => json(req, res, 200, { services: db.prepare('SELECT * FROM services ORDER BY sort_order,id').all() }), true);
route('POST', '/api/admin/services', async (req, res) => {
  const b = await readJson(req); const name = cleanStr(b.name, 80); if (name.length < 2) throw new HttpError(422, 'Service name is required.');
  const img = cleanStr(b.image_url, 300); if (img && !imgUrlOk(img)) throw new HttpError(422, 'Invalid image.');
  const max = db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 n FROM services').get().n;
  const r = db.prepare('INSERT INTO services(name,description,image_url,sort_order,is_active) VALUES(?,?,?,?,?)').run(name, cleanStr(b.description, 400), img, max, toBool(b.is_active !== false));
  json(req, res, 201, { service: db.prepare('SELECT * FROM services WHERE id=?').get(r.lastInsertRowid) });
}, true);
route('PUT', '/api/admin/services/:id', async (req, res, ctx) => {
  const b = await readJson(req); const cur = db.prepare('SELECT * FROM services WHERE id=?').get(ctx.m[1]); if (!cur) throw new HttpError(404, 'Not found.');
  const name = cleanStr(b.name ?? cur.name, 80); if (name.length < 2) throw new HttpError(422, 'Service name is required.');
  const img = cleanStr(b.image_url ?? cur.image_url, 300); if (img && !imgUrlOk(img)) throw new HttpError(422, 'Invalid image.');
  db.prepare('UPDATE services SET name=?,description=?,image_url=?,sort_order=?,is_active=? WHERE id=?').run(name, cleanStr(b.description ?? cur.description, 400), img, Number.isInteger(b.sort_order) ? b.sort_order : cur.sort_order, b.is_active === undefined ? cur.is_active : toBool(b.is_active), cur.id);
  json(req, res, 200, { service: db.prepare('SELECT * FROM services WHERE id=?').get(cur.id) });
}, true);
route('DELETE', '/api/admin/services/:id', (req, res, ctx) => { const old = db.prepare('SELECT image_url FROM services WHERE id=?').get(ctx.m[1]); db.prepare('DELETE FROM services WHERE id=?').run(ctx.m[1]); removeUploadIfOrphan(old?.image_url); json(req, res, 200, { ok: true }); }, true);

const pkgOut = (r) => ({ ...r, features: safeArr(r.features) });
const pkgFields = (b, cur = {}) => ({
  name: cleanStr(b.name ?? cur.name, 80), description: cleanStr(b.description ?? cur.description, 400), price_text: cleanStr(b.price_text ?? cur.price_text, 60),
  features: JSON.stringify((Array.isArray(b.features) ? b.features : safeArr(cur.features || '[]')).map((x) => cleanStr(x, 120)).filter(Boolean).slice(0, 12)),
});
route('GET', '/api/admin/packages', (req, res) => json(req, res, 200, { packages: db.prepare('SELECT * FROM packages ORDER BY sort_order,id').all().map(pkgOut) }), true);
route('POST', '/api/admin/packages', async (req, res) => {
  const b = await readJson(req); const f = pkgFields(b); if (f.name.length < 2) throw new HttpError(422, 'Package name is required.');
  const max = db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 n FROM packages').get().n;
  const r = db.prepare('INSERT INTO packages(name,description,price_text,features,is_featured,sort_order,is_active) VALUES(?,?,?,?,?,?,?)').run(f.name, f.description, f.price_text, f.features, toBool(b.is_featured), max, toBool(b.is_active !== false));
  json(req, res, 201, { package: pkgOut(db.prepare('SELECT * FROM packages WHERE id=?').get(r.lastInsertRowid)) });
}, true);
route('PUT', '/api/admin/packages/:id', async (req, res, ctx) => {
  const b = await readJson(req); const cur = db.prepare('SELECT * FROM packages WHERE id=?').get(ctx.m[1]); if (!cur) throw new HttpError(404, 'Not found.');
  const f = pkgFields(b, cur); if (f.name.length < 2) throw new HttpError(422, 'Package name is required.');
  db.prepare('UPDATE packages SET name=?,description=?,price_text=?,features=?,is_featured=?,sort_order=?,is_active=? WHERE id=?').run(f.name, f.description, f.price_text, f.features, b.is_featured === undefined ? cur.is_featured : toBool(b.is_featured), Number.isInteger(b.sort_order) ? b.sort_order : cur.sort_order, b.is_active === undefined ? cur.is_active : toBool(b.is_active), cur.id);
  json(req, res, 200, { package: pkgOut(db.prepare('SELECT * FROM packages WHERE id=?').get(cur.id)) });
}, true);
route('DELETE', '/api/admin/packages/:id', (req, res, ctx) => { db.prepare('DELETE FROM packages WHERE id=?').run(ctx.m[1]); json(req, res, 200, { ok: true }); }, true);

/* ---------- admin: gallery + uploads ---------- */
const CATS = Object.values(dbm.GALLERY_CATS);
route('GET', '/api/admin/gallery', (req, res) => json(req, res, 200, { images: db.prepare('SELECT * FROM gallery_images ORDER BY sort_order,id').all(), categories: CATS }), true);
route('POST', '/api/admin/gallery', async (req, res) => {
  const b = await readJson(req); if (!CATS.includes(b.category)) throw new HttpError(422, 'Choose a category.');
  const url = cleanStr(b.image_url, 300); if (!url.startsWith('/uploads/') || !imgUrlOk(url)) throw new HttpError(422, 'Upload an image first.');
  const max = db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 n FROM gallery_images').get().n;
  const alt = cleanStr(b.alt_text, 160) || `${b.category} mehendi design by HENNA ROYALE`;
  const r = db.prepare('INSERT INTO gallery_images(category,image_url,alt_text,is_sample,sort_order) VALUES(?,?,?,0,?)').run(b.category, url, alt, max);
  json(req, res, 201, { image: db.prepare('SELECT * FROM gallery_images WHERE id=?').get(r.lastInsertRowid) });
}, true);
route('PUT', '/api/admin/gallery/:id', async (req, res, ctx) => {
  const b = await readJson(req); const cur = db.prepare('SELECT * FROM gallery_images WHERE id=?').get(ctx.m[1]); if (!cur) throw new HttpError(404, 'Not found.');
  const cat = b.category ?? cur.category; if (!CATS.includes(cat)) throw new HttpError(422, 'Invalid category.');
  db.prepare('UPDATE gallery_images SET category=?, alt_text=? WHERE id=?').run(cat, cleanStr(b.alt_text ?? cur.alt_text, 160), cur.id);
  json(req, res, 200, { image: db.prepare('SELECT * FROM gallery_images WHERE id=?').get(cur.id) });
}, true);
route('DELETE', '/api/admin/gallery/:id', (req, res, ctx) => {
  const cur = db.prepare('SELECT * FROM gallery_images WHERE id=?').get(ctx.m[1]); if (!cur) throw new HttpError(404, 'Not found.');
  db.prepare('DELETE FROM gallery_images WHERE id=?').run(cur.id); removeUploadIfOrphan(cur.image_url);
  json(req, res, 200, { ok: true });
}, true);
function removeUploadIfOrphan(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  const used = db.prepare('SELECT (SELECT COUNT(*) FROM gallery_images WHERE image_url=?)+(SELECT COUNT(*) FROM services WHERE image_url=?) c').get(url, url).c;
  if (!used) fs.rm(path.join(UPLOAD_DIR, path.basename(url)), () => {});
}
function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
route('POST', '/api/admin/upload', async (req, res) => {
  const buf = await readBody(req, 8 * 1024 * 1024); const ext = sniffImage(buf);
  if (!ext) throw new HttpError(415, 'Please upload a JPG, PNG or WebP image.');
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  json(req, res, 201, { url: '/uploads/' + name });
}, true);

/* ---------- admin: settings ---------- */
const MISSING_LABELS = { owner_name: 'Owner / contact name', phone: 'Business phone', whatsapp: 'WhatsApp number', email: 'Email', instagram: 'Instagram username', studio_address: 'Studio address' };
function settingsPayload() {
  const s = dbm.getSettings(db);
  const missing = Object.entries(MISSING_LABELS).filter(([k]) => !s[k]).map(([, l]) => l);
  const hasRealPhoto = db.prepare('SELECT COUNT(*) c FROM gallery_images WHERE is_sample=0').get().c > 0;
  if (!hasRealPhoto) missing.push('Actual business photographs (gallery currently shows sample artwork)');
  if (!db.prepare("SELECT COUNT(*) c FROM packages WHERE is_active=1 AND price_text<>''").get().c) missing.push('Actual service prices');
  return { settings: Object.fromEntries(Object.keys(dbm.SETTING_DEFAULTS).map((k) => [k, s[k] ?? ''])), missing, integrations: integrationStatus() };
}
route('GET', '/api/admin/settings', (req, res) => json(req, res, 200, settingsPayload()), true);
route('PUT', '/api/admin/settings', async (req, res) => {
  const b = await readJson(req); const errs = {}; const out = {};
  const text = { owner_name: 80, studio_address: 300, tagline: 80 };
  for (const [k, max] of Object.entries(text)) if (b[k] !== undefined) out[k] = cleanStr(b[k], max);
  for (const k of ['phone', 'whatsapp', 'notify_whatsapp_to']) if (b[k] !== undefined) { const raw = cleanStr(b[k], 20); const digits = raw.replace(/\D/g, ''); if (raw && (digits.length < 10 || digits.length > 13)) errs[k] = 'Enter a valid phone number with 10–13 digits.'; out[k] = raw ? (V.normPhone(raw) || '+' + digits) : ''; }
  for (const k of ['email', 'notify_email_to']) if (b[k] !== undefined) { const e = cleanStr(b[k], 120).toLowerCase(); if (e && !V.isEmail(e)) errs[k] = 'Enter a valid email address.'; out[k] = e; }
  if (b.instagram !== undefined) { const raw = cleanStr(b.instagram, 120); const u = igUser(raw); if (raw && !u) errs.instagram = 'Enter the Instagram username (e.g. hennaroyale).'; out.instagram = u; }
  for (const k of ['notify_email_enabled', 'notify_whatsapp_enabled', 'notify_customer_ack']) if (b[k] !== undefined) out[k] = b[k] ? '1' : '0';
  if (out.tagline === '') delete out.tagline;
  if (Object.keys(errs).length) throw new HttpError(422, 'Please correct the highlighted fields.', { errors: errs });
  for (const [k, v] of Object.entries(out)) dbm.setSetting(db, k, v);
  json(req, res, 200, settingsPayload());
}, true);

/* ---------- pages ---------- */
let indexTpl = null;
function renderIndex(req) {
  if (!indexTpl || process.env.NODE_ENV !== 'production') indexTpl = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const base = siteUrl(req); const s = publicSettings();
  const ld = { '@context': 'https://schema.org', '@type': 'LocalBusiness', name: 'HENNA ROYALE', slogan: 'The Art of Mehendi', url: base + '/', image: base + ogPath(),
    description: 'Premium bridal, Arabic and traditional mehendi services with home service and studio appointments in Latur and Ausa, Maharashtra.',
    areaServed: [{ '@type': 'City', name: 'Latur' }, { '@type': 'City', name: 'Ausa' }], priceRange: undefined };
  if (s.phone) ld.telephone = s.phone; if (s.email) ld.email = s.email;
  if (s.instagram) ld.sameAs = ['https://www.instagram.com/' + s.instagram];
  const jsonLd = JSON.stringify(ld).replace(/</g, '\\u003c');
  return indexTpl.replace(/\{\{CANONICAL\}\}/g, base + '/').replace(/\{\{OG_IMAGE\}\}/g, base + ogPath()).replace('{{JSONLD}}', jsonLd);
}
const ogPath = () => (fs.existsSync(path.join(PUBLIC, 'img', 'og-image.png')) ? '/img/og-image.png' : '/img/og-image.svg');

function serveFile(req, res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(req, res);
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': type, ETag: etag, 'Cache-Control': cache };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ...SEC_HEADERS, ETag: etag, 'Cache-Control': cache }); return res.end(); }
    fs.readFile(file, (e, buf) => (e ? notFound(req, res) : send(req, res, 200, buf, headers)));
  });
}
function notFound(req, res) {
  if ((req.headers.accept || '').includes('application/json') || req.url.startsWith('/api/')) return json(req, res, 404, { error: 'Not found.' });
  send(req, res, 404, Buffer.from('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Page not found – HENNA ROYALE</title><body style="font-family:Georgia,serif;background:#F8F4EC;color:#35251F;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center"><div><h1>Page not found</h1><p><a href="/" style="color:#593B2C">Return to HENNA ROYALE</a></p></div>'), { 'Content-Type': 'text/html; charset=utf-8' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'); const p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) {
      const route_ = routes.find((r) => r.method === req.method && r.re.test(p));
      if (!route_) return json(req, res, routes.some((r) => r.re.test(p)) ? 405 : 404, { error: 'Not found.' });
      const mutating = req.method !== 'GET' && req.method !== 'HEAD';
      if (mutating) {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked.');
        if (req.headers['x-requested-with'] !== 'fetch') throw new HttpError(403, 'Missing request header.');
      }
      const ctx = { url, m: p.match(route_.re), admin: null };
      if (route_.admin) { ctx.admin = getAdmin(req); if (!ctx.admin) throw new HttpError(401, 'Please sign in.'); }
      return await route_.handler(req, res, ctx);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(req, res, 405, { error: 'Method not allowed.' });
    if (p === '/' || p === '/index.html') return send(req, res, 200, Buffer.from(renderIndex(req)), { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    if (p === '/admin' || p === '/admin/') return serveFile(req, res, path.join(PUBLIC, 'admin', 'index.html'), 'no-store');
    if (p === '/robots.txt') return send(req, res, 200, Buffer.from(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${siteUrl(req)}/sitemap.xml\n`), { 'Content-Type': MIME['.txt'] });
    if (p === '/sitemap.xml') return send(req, res, 200, Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${siteUrl(req)}/</loc></url></urlset>`), { 'Content-Type': MIME['.xml'] });
    if (p.startsWith('/uploads/')) { const n = p.slice(9); if (!/^[a-f0-9]{24}\.(jpg|png|webp)$/.test(n)) return notFound(req, res); return serveFile(req, res, path.join(UPLOAD_DIR, n), 'public, max-age=604800, immutable'); }
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC + path.sep)) return notFound(req, res);
    const isAdminAsset = file.startsWith(path.join(PUBLIC, 'admin') + path.sep);
    return serveFile(req, res, file, isAdminAsset || /\.(js|css|html)$/.test(file) ? 'no-cache' : 'public, max-age=86400');
  } catch (e) {
    if (e instanceof HttpError) { if (!res.headersSent) json(req, res, e.status, { error: e.message, ...(e.extra || {}) }); return; }
    console.error(e);
    if (!res.headersSent) json(req, res, 500, { error: 'Something went wrong. Please try again.' });
  }
});
server.requestTimeout = 30000;
if (require.main === module) server.listen(PORT, () => console.log(`HENNA ROYALE running on http://localhost:${PORT}  (data: ${DATA_DIR})`));
module.exports = { server, db };
