'use strict';
// Notification senders. Everything here is best-effort: a failure is logged to
// notification_log and never prevents a booking from being saved.
const env = process.env;

function integrationStatus() {
  return {
    email: { configured: !!(env.RESEND_API_KEY && env.EMAIL_FROM), provider: 'Resend' },
    whatsapp: { configured: !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID), provider: 'WhatsApp Business Cloud API', ownerTemplate: !!env.WHATSAPP_OWNER_TEMPLATE, customerTemplate: !!env.WHATSAPP_CUSTOMER_TEMPLATE },
  };
}
const waDigits = (n) => { const d = String(n || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
const fmtTime = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const fmtDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const locationText = (b) => [b.area, b.city === 'Other' ? b.other_city : b.city].filter(Boolean).join(', ') + (b.latitude != null ? ` (GPS: https://maps.google.com/?q=${b.latitude},${b.longitude})` : '');

function bookingFields(b) {
  return { name: b.customer_name, phone: b.phone, service: b.service_name, when: `${fmtDate(b.appointment_date)}, ${fmtTime(b.appointment_time)}`, type: b.service_type, location: locationText(b) };
}
function ownerText(b) {
  const f = bookingFields(b);
  return `New HENNA ROYALE booking request (${b.booking_code})\nCustomer: ${f.name}\nMobile: ${f.phone}\nService: ${f.service}\nDate & time: ${f.when}\nType: ${f.type}\nLocation: ${f.location}\nStatus: ${b.status} – not confirmed yet.`;
}

async function postJson(url, headers, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
async function sendEmail(to, subject, text) {
  await postJson('https://api.resend.com/emails', { authorization: `Bearer ${env.RESEND_API_KEY}` }, { from: env.EMAIL_FROM, to: [to], subject, text });
}
async function sendWhatsApp(to, template, params, text) {
  const body = { messaging_product: 'whatsapp', to: waDigits(to) };
  if (template) { body.type = 'template'; body.template = { name: template, language: { code: env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p).replace(/\s+/g, ' ').slice(0, 200) })) }] }; }
  else { body.type = 'text'; body.text = { body: text }; }
  await postJson(`https://graph.facebook.com/v20.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, { authorization: `Bearer ${env.WHATSAPP_TOKEN}` }, body);
}

async function notifyBooking(db, b, s) {
  const log = (channel, recipient, status, detail = '') => db.prepare('INSERT INTO notification_log(booking_id,channel,recipient,status,detail) VALUES(?,?,?,?,?)').run(b.id, channel, recipient, status, String(detail).slice(0, 300));
  const st = integrationStatus(); const f = bookingFields(b);
  const tasks = [];
  // Owner email
  if (s.notify_email_enabled === '1') {
    if (st.email.configured && s.notify_email_to) tasks.push(['email-owner', s.notify_email_to, () => sendEmail(s.notify_email_to, `New booking request ${b.booking_code} – ${f.name}`, ownerText(b))]);
    else log('email-owner', s.notify_email_to || '', 'skipped', 'Email not configured (missing API key/sender or recipient).');
  }
  // Owner WhatsApp
  if (s.notify_whatsapp_enabled === '1') {
    if (st.whatsapp.configured && s.notify_whatsapp_to) tasks.push(['whatsapp-owner', s.notify_whatsapp_to, () => sendWhatsApp(s.notify_whatsapp_to, env.WHATSAPP_OWNER_TEMPLATE, [f.name, f.phone, f.service, f.when, f.type, f.location], ownerText(b))]);
    else log('whatsapp-owner', s.notify_whatsapp_to || '', 'skipped', 'WhatsApp not configured (missing token/phone number ID or recipient).');
  }
  // Optional customer acknowledgement (WhatsApp, approved template required)
  if (s.notify_customer_ack === '1') {
    if (st.whatsapp.configured && env.WHATSAPP_CUSTOMER_TEMPLATE) tasks.push(['whatsapp-customer', b.phone, () => sendWhatsApp(b.phone, env.WHATSAPP_CUSTOMER_TEMPLATE, [f.name, f.service, f.when, f.type, b.booking_code], '')]);
    else log('whatsapp-customer', b.phone, 'skipped', 'Customer acknowledgement needs WhatsApp credentials and an approved template.');
  }
  await Promise.all(tasks.map(async ([ch, to, fn]) => { try { await fn(); log(ch, to, 'sent'); } catch (e) { log(ch, to, 'failed', e.message); } }));
}
module.exports = { notifyBooking, integrationStatus, waDigits };
