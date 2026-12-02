'use strict';
const SLOTS = [];
for (let h = 9; h <= 20; h++) for (const m of [0, 30]) { if (h === 20 && m === 30) continue; SLOTS.push(String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')); }
const CITIES = ['Latur', 'Ausa', 'Other'];
const SERVICE_TYPES = ['Home Service', 'Studio Appointment'];
const STATUSES = ['New', 'Pending', 'Confirmed', 'Completed', 'Cancelled'];

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
function normPhone(s) {
  let d = String(s || '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3); else if (d.startsWith('91') && d.length === 12) d = d.slice(2); else if (d.startsWith('0') && d.length === 11) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? '+91' + d : null;
}
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

function validateBooking(b, services) {
  const e = {}; const v = {};
  v.name = clean(b.name, 80); if (v.name.length < 2) e.name = 'Please enter your full name.';
  v.phone = normPhone(b.phone); if (!v.phone) e.phone = 'Enter a valid 10-digit Indian mobile number (starting 6–9).';
  const svc = services.find((s) => String(s.id) === String(b.service_id));
  if (!svc) e.service_id = 'Please choose a mehendi service.'; else { v.service_id = svc.id; v.service_name = svc.name; }
  v.date = clean(b.date, 10);
  if (!validDate(v.date)) e.date = 'Please choose an appointment date.';
  else if (v.date < todayIST()) e.date = 'Appointment date cannot be in the past.';
  else if (v.date > addDays(todayIST(), 365)) e.date = 'Please choose a date within the next 12 months.';
  v.time = clean(b.time, 5); if (!SLOTS.includes(v.time)) e.time = 'Please choose a preferred time.';
  v.city = clean(b.city, 10); if (!CITIES.includes(v.city)) e.city = 'Please select your city.';
  v.other_city = clean(b.other_city, 60);
  if (v.city === 'Other' && v.other_city.length < 2) e.other_city = 'Please enter your city or village name.';
  if (v.city !== 'Other') v.other_city = '';
  v.area = clean(b.area, 100); if (v.area.length < 2) e.area = 'Please enter your area or locality.';
  v.service_type = clean(b.service_type, 30); if (!SERVICE_TYPES.includes(v.service_type)) e.service_type = 'Please choose Home Service or Studio Appointment.';
  v.address = clean(b.address, 300); v.landmark = clean(b.landmark, 120);
  if (v.service_type === 'Home Service') {
    if (v.address.length < 10) e.address = 'Please enter your full address for the home visit.';
    if (v.landmark.length < 2) e.landmark = 'Please add a nearby landmark.';
  }
  v.message = clean(b.message, 600);
  v.latitude = null; v.longitude = null;
  if (b.share_location === true && b.latitude != null && b.longitude != null) {
    const la = Number(b.latitude), lo = Number(b.longitude);
    if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) { v.latitude = Math.round(la * 1e6) / 1e6; v.longitude = Math.round(lo * 1e6) / 1e6; }
    else e.location = 'The shared location looks invalid. Please try again or enter your address manually.';
  }
  return { errors: e, value: v };
}
const isEmail = (s) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(s);
module.exports = { SLOTS, CITIES, SERVICE_TYPES, STATUSES, clean, normPhone, todayIST, validateBooking, isEmail };
