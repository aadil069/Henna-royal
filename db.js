'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sqlite.sql'), 'utf8');

const SETTING_DEFAULTS = {
  business_name: 'HENNA ROYALE', tagline: 'The Art of Mehendi',
  owner_name: '', phone: '', whatsapp: '', email: '', instagram: '', studio_address: '',
  notify_email_enabled: '0', notify_email_to: '', notify_whatsapp_enabled: '0', notify_whatsapp_to: '', notify_customer_ack: '0',
};
const PUBLIC_SETTINGS = ['business_name', 'tagline', 'phone', 'whatsapp', 'email', 'instagram', 'studio_address'];

const SERVICES = [
  ['bridal', 'Bridal Mehendi', 'Detailed, elegant designs for the bride – hands, arms and feet – created for your wedding celebrations.', '/img/bridal-1.svg'],
  ['arabic', 'Arabic Mehendi', 'Flowing vines, bold florals and graceful open spaces for a modern, refined look.', '/img/arabic-1.svg'],
  ['traditional', 'Traditional Mehendi', 'Classic motifs – paisleys, mandalas and fine patterns – rooted in timeless Indian design.', '/img/traditional-1.svg'],
  ['engagement', 'Engagement Mehendi', 'Romantic designs for your engagement and pre-wedding functions.', '/img/engagement-1.svg'],
  ['party', 'Party Mehendi', 'Stylish designs for sangeet, baby showers, birthdays and get-togethers.', '/img/arabic-2.svg'],
  ['festival', 'Festival Mehendi', 'Festive designs for Karwa Chauth, Teej, Diwali, Eid and other celebrations.', '/img/festival-1.svg'],
  ['minimal', 'Minimal Mehendi', 'Light, simple designs for everyday elegance, fingertips and small occasions.', '/img/minimal-1.svg'],
];
const GALLERY_CATS = { bridal: 'Bridal', arabic: 'Arabic', traditional: 'Traditional', engagement: 'Engagement', minimal: 'Minimal', festival: 'Festival' };
const PACKAGES = [
  ['Bridal Package', 'Package details will be shared on enquiry.', 1],
  ['Engagement & Party Package', 'Package details will be shared on enquiry.', 0],
  ['Festival & Minimal Package', 'Package details will be shared on enquiry.', 0],
];

function open(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'henna-royale.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const seeded = db.prepare("SELECT value FROM settings WHERE key='seeded'").get();
  if (!seeded) {
    db.exec('BEGIN');
    const sSet = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
    for (const [k, v] of Object.entries(SETTING_DEFAULTS)) sSet.run(k, v);
    const sSvc = db.prepare('INSERT INTO services(slug,name,description,image_url,sort_order) VALUES(?,?,?,?,?)');
    SERVICES.forEach((s, i) => sSvc.run(...s, i));
    const sPkg = db.prepare("INSERT INTO packages(name,description,price_text,features,is_featured,sort_order) VALUES(?,?,'','[]',?,?)");
    PACKAGES.forEach((p, i) => sPkg.run(p[0], p[1], p[2], i));
    const sImg = db.prepare('INSERT INTO gallery_images(category,image_url,alt_text,is_sample,sort_order) VALUES(?,?,?,1,?)');
    let n = 0;
    for (const [slug, label] of Object.entries(GALLERY_CATS)) for (const v of [1, 2]) sImg.run(label, `/img/${slug}-${v}.svg`, `Sample ${label.toLowerCase()} mehendi design illustration`, n++);
    db.prepare("INSERT INTO settings(key,value) VALUES('seeded','1')").run();
    db.exec('COMMIT');
  }
  return db;
}
const getSettings = (db) => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]));
const setSetting = (db, k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v ?? ''));
module.exports = { open, getSettings, setSetting, SETTING_DEFAULTS, PUBLIC_SETTINGS, GALLERY_CATS };
