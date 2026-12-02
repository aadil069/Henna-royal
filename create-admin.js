'use strict';
// Creates (or resets the password of) an Owner Admin. Run: npm run create-admin
const path = require('path');
const readline = require('readline');
const dbm = require('../lib/db');
const { hashPassword, passwordProblem } = require('../lib/auth');
const { isEmail } = require('../lib/validate');
try { for (const l of require('fs').readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch {}
const db = dbm.open(path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data')));

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let muted = false;
rl._writeToOutput = (s) => { if (!muted || s.includes('\n') || s.includes('\r')) rl.output.write(s); else rl.output.write('*'); };
const ask = (q, mute = false) => new Promise((r) => { rl.question(q, (a) => { muted = false; r(a); }); muted = mute; });
(async () => {
  const email = (process.env.ADMIN_EMAIL || await ask('Owner admin email: ')).trim().toLowerCase();
  if (!isEmail(email)) { console.error('Invalid email.'); process.exit(1); }
  const pw = process.env.ADMIN_PASSWORD || await ask('Password (min 10 chars, letters + numbers): ', true);
  const problem = passwordProblem(pw); if (problem) { console.error('\n' + problem); process.exit(1); }
  const existing = db.prepare('SELECT id FROM admins WHERE email=?').get(email);
  if (existing) { db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(hashPassword(pw), existing.id); db.prepare('DELETE FROM sessions WHERE admin_id=?').run(existing.id); console.log('\nPassword updated for', email); }
  else { db.prepare("INSERT INTO admins(email,name,password_hash,role) VALUES(?,?,?, 'owner')").run(email, 'Owner', hashPassword(pw)); console.log('\nOwner admin created:', email); }
  rl.close();
})();
