(() => {
  'use strict';
  document.documentElement.classList.add('js');
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = { data: null, cat: 'All', gallery: [], lb: 0, lat: null, lng: null, key: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2) + '0000' };
  const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); };
  const fmt12 = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const waNum = (n) => { const d = String(n || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };

  /* ---- header / menu / reveal ---- */
  const header = $('.site-header'), menuBtn = $('#menuBtn');
  const onScroll = () => header.classList.toggle('solid', scrollY > 40 || document.body.classList.contains('menu-open'));
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
  const setMenu = (open) => { document.body.classList.toggle('menu-open', open); header.classList.toggle('menu-open', open); menuBtn.setAttribute('aria-expanded', open); menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); onScroll(); };
  menuBtn.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
  $$('#nav a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .12, rootMargin: '0px 0px -40px 0px' }) : null;
  const watch = (el) => (io ? io.observe(el) : el.classList.add('in'));
  $$('.reveal').forEach(watch);
  const secs = $$('main section[id]'); const links = $$('#nav a[href^="#"]:not(.btn)');
  if ('IntersectionObserver' in window) {
    const so = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const id = e.target.id; links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + id)); } }), { rootMargin: '-45% 0px -50% 0px' });
    secs.forEach((s) => so.observe(s));
  }
  $('#yr').textContent = new Date().getFullYear();

  /* ---- load data ---- */
  fetch('/api/public').then((r) => { if (!r.ok) throw 0; return r.json(); }).then((d) => { state.data = d; render(d); }).catch(() => {
    $('#serviceCards').innerHTML = '<p class="muted center">We couldn’t load this section. Please refresh the page.</p>';
  });

  function render(d) {
    renderServices(d.services); renderGallery(d.gallery); renderPackages(d.packages); renderContact(d.settings); setupForm(d);
  }

  function renderServices(list) {
    const box = $('#serviceCards');
    if (!list.length) { box.innerHTML = '<p class="muted center">Services will be listed here soon.</p>'; return; }
    box.innerHTML = list.map((s) => `<article class="card reveal"><div class="img"><img src="${esc(s.image_url)}" alt="${esc(s.name)} – sample design" loading="lazy" width="800" height="600"></div><div class="body"><h3>${esc(s.name)}</h3><p>${esc(s.description)}</p><button class="btn btn-outline btn-sm" type="button" data-service="${s.id}">Enquire</button></div></article>`).join('');
    $$('.card', box).forEach(watch);
    $$('button[data-service]', box).forEach((b) => b.addEventListener('click', () => { goBook({ service: b.dataset.service }); }));
  }

  /* ---- gallery ---- */
  function renderGallery(list) {
    state.all = list;
    const cats = ['All', ...new Set(list.map((g) => g.category))];
    const fb = $('#galleryFilters');
    fb.innerHTML = cats.map((c) => `<button type="button" class="chip" aria-pressed="${c === state.cat}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    $$('.chip', fb).forEach((b) => b.addEventListener('click', () => { state.cat = b.dataset.cat; renderGallery(state.all); }));
    state.gallery = state.cat === 'All' ? list : list.filter((g) => g.category === state.cat);
    const hasSample = list.some((g) => g.is_sample);
    $('#galleryNote').textContent = hasSample ? 'Sample illustrations are shown for design inspiration. They are not photographs of completed client work.' : '';
    $('#galleryGrid').innerHTML = state.gallery.length ? state.gallery.map((g, i) => `<button type="button" class="g-item" data-i="${i}" aria-label="View ${esc(g.alt_text)}"><img src="${esc(g.image_url)}" alt="${esc(g.alt_text)}" loading="lazy" width="800" height="1000">${g.is_sample ? '<span class="tag">Sample</span>' : ''}<span class="cat">${esc(g.category)}</span></button>`).join('') : '<p class="muted center">No images in this category yet.</p>';
    $$('.g-item').forEach((b) => b.addEventListener('click', () => openLb(+b.dataset.i)));
  }
  const lb = $('#lightbox');
  function openLb(i) { state.lb = (i + state.gallery.length) % state.gallery.length; const g = state.gallery[state.lb]; $('#lbImg').src = g.image_url; $('#lbImg').alt = g.alt_text; $('#lbCap').textContent = g.category + (g.is_sample ? ' – sample illustration' : ''); if (!lb.open) lb.showModal(); }
  $('#lbClose').addEventListener('click', () => lb.close());
  $('#lbPrev').addEventListener('click', () => openLb(state.lb - 1)); $('#lbNext').addEventListener('click', () => openLb(state.lb + 1));
  lb.addEventListener('click', (e) => { if (e.target === lb) lb.close(); });
  lb.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') openLb(state.lb - 1); if (e.key === 'ArrowRight') openLb(state.lb + 1); });

  /* ---- packages ---- */
  function renderPackages(list) {
    const box = $('#pkgGrid');
    if (!list.length) { box.innerHTML = '<p class="muted center">Packages will be announced soon. Please send us an appointment request for a quote.</p>'; return; }
    box.innerHTML = list.map((p) => `<article class="pkg reveal${p.is_featured ? ' featured' : ''}">${p.is_featured ? '<div class="badge">Most Popular</div>' : ''}<h3>${esc(p.name)}</h3><div class="price">${esc(p.price_text || 'Contact for Pricing')}</div><p>${esc(p.description)}</p>${p.features.length ? `<ul>${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}<button class="btn btn-outline btn-sm" type="button" data-pkg="${esc(p.name)}">Enquire</button></article>`).join('');
    $$('.pkg', box).forEach(watch);
    $$('button[data-pkg]', box).forEach((b) => b.addEventListener('click', () => goBook({ message: `I’m interested in the “${b.dataset.pkg}”.` })));
  }

  /* ---- contact ---- */
  function renderContact(s) {
    const soon = '<span class="soon">Details coming soon</span>';
    $('#cPhone').innerHTML = s.phone ? `<a href="tel:${esc(s.phone.replace(/[^\d+]/g, ''))}">${esc(s.phone)}</a>` : soon;
    $('#cWhats').innerHTML = s.whatsapp ? `<a href="https://wa.me/${waNum(s.whatsapp)}" target="_blank" rel="noopener">${esc(s.whatsapp)}</a>` : soon;
    $('#cEmail').innerHTML = s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : soon;
    $('#cInsta').innerHTML = s.instagram ? `<a href="https://www.instagram.com/${esc(s.instagram)}" target="_blank" rel="noopener">@${esc(s.instagram)}</a>` : soon;
    $('#cStudio').innerHTML = s.studio_address ? esc(s.studio_address).replace(/\n/g, '<br>') : soon;
    if (s.whatsapp) { $('#waWrap').hidden = false; $('#waBtn').href = `https://wa.me/${waNum(s.whatsapp)}?text=${encodeURIComponent('Hello HENNA ROYALE, I would like to enquire about mehendi services.')}`; }
    const a = $('#studioAddrText'); if (s.studio_address) { a.textContent = s.studio_address; a.classList.add('set'); }
    if (s.studio_address) $('#studioNoteAddr').textContent = s.studio_address;
  }

  /* ---- booking form ---- */
  const form = $('#bookForm');
  function setupForm(d) {
    $('#f_service').innerHTML = '<option value="">Select a service</option>' + d.services.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    $('#f_time').innerHTML = '<option value="">Select time</option>' + d.timeSlots.map((t) => `<option value="${t}">${fmt12(t)}</option>`).join('');
    $('#f_date').min = d.today; const max = new Date(d.today + 'T00:00:00Z'); max.setUTCFullYear(max.getUTCFullYear() + 1); $('#f_date').max = max.toISOString().slice(0, 10);
    toggleType(); toggleCity();
  }
  function goBook(pref = {}) {
    if (pref.type) { const r = $(`input[name=service_type][value="${pref.type}"]`); if (r) { r.checked = true; toggleType(); } }
    if (pref.service) $('#f_service').value = pref.service;
    if (pref.message && !$('#f_msg').value) $('#f_msg').value = pref.message;
    $('#booking').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => $('#bookOk').hidden ? $('#f_name').focus({ preventScroll: true }) : null, 700);
  }
  $$('a[data-type]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); goBook({ type: a.dataset.type }); }));

  const typeVal = () => $('input[name=service_type]:checked').value;
  function toggleType() { const home = typeVal() === 'Home Service'; $('#homeFields').hidden = !home; $('#studioNote').hidden = home; }
  function toggleCity() { $('#otherCityField').hidden = $('#f_city').value !== 'Other'; }
  $$('input[name=service_type]').forEach((r) => r.addEventListener('change', toggleType));
  $('#f_city').addEventListener('change', toggleCity);

  const setErr = (name, msg) => {
    const p = $(`.err[data-for="${name}"]`); if (p) { p.textContent = msg || ''; p.id = p.id || 'err_' + name; }
    const inp = form.elements[name]; const el = inp && (inp.length ? null : inp);
    if (el) { el.classList.toggle('invalid', !!msg); if (msg) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', p.id); } else el.removeAttribute('aria-invalid'); }
  };
  const FIELDS = ['name', 'phone', 'service_id', 'date', 'time', 'city', 'area', 'other_city', 'address', 'landmark', 'service_type'];
  const normPhone = (s) => { let d = String(s).replace(/[\s\-().]/g, ''); if (d.startsWith('+91')) d = d.slice(3); else if (d.startsWith('91') && d.length === 12) d = d.slice(2); else if (d.startsWith('0') && d.length === 11) d = d.slice(1); return /^[6-9]\d{9}$/.test(d) ? d : null; };
  function clientValidate() {
    const f = form.elements, e = {}, home = typeVal() === 'Home Service';
    if (f.name.value.trim().length < 2) e.name = 'Please enter your full name.';
    if (!normPhone(f.phone.value)) e.phone = 'Enter a valid 10-digit Indian mobile number (starting 6–9).';
    if (!f.service_id.value) e.service_id = 'Please choose a mehendi service.';
    if (!f.date.value) e.date = 'Please choose an appointment date.'; else if (f.date.value < state.data.today) e.date = 'Appointment date cannot be in the past.';
    if (!f.time.value) e.time = 'Please choose a preferred time.';
    if (!f.city.value) e.city = 'Please select your city.';
    if (f.city.value === 'Other' && f.other_city.value.trim().length < 2) e.other_city = 'Please enter your city or village name.';
    if (f.area.value.trim().length < 2) e.area = 'Please enter your area or locality.';
    if (home && f.address.value.trim().length < 10) e.address = 'Please enter your full address for the home visit.';
    if (home && f.landmark.value.trim().length < 2) e.landmark = 'Please add a nearby landmark.';
    return e;
  }
  const showErrors = (e) => { FIELDS.forEach((n) => setErr(n, e[n])); const first = FIELDS.find((n) => e[n]); if (first) { const el = form.elements[first]; (el.length ? el[0] : el).focus(); } };
  form.addEventListener('input', (ev) => { const n = ev.target.name; if (n && FIELDS.includes(n)) setErr(n, ''); });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('#submitBtn'); if (btn.classList.contains('is-loading')) return; // block double submit
    $('#formErr').hidden = true;
    const e = clientValidate(); if (Object.keys(e).length) { showErrors(e); return; }
    FIELDS.forEach((n) => setErr(n, ''));
    const f = form.elements, home = typeVal() === 'Home Service';
    const payload = { idempotency_key: state.key, website: f.website.value, name: f.name.value, phone: f.phone.value, service_id: f.service_id.value, date: f.date.value, time: f.time.value, city: f.city.value, other_city: f.other_city.value, area: f.area.value, service_type: typeVal(), address: home ? f.address.value : '', landmark: home ? f.landmark.value : '', message: f.message.value, share_location: false };
    if (home && state.lat != null) { payload.share_location = true; payload.latitude = state.lat; payload.longitude = state.lng; }
    btn.classList.add('is-loading'); btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify(payload) });
      const j = await res.json().catch(() => ({}));
      if (res.status === 422 && j.errors) { showErrors(j.errors); throw new Error(j.error); }
      if (!res.ok) throw new Error(j.error || 'We could not submit your request. Please try again.');
      $('#bookRef').textContent = j.booking_code; form.hidden = true; const ok = $('#bookOk'); ok.hidden = false; ok.focus(); ok.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      const m = $('#formErr'); m.textContent = (err instanceof TypeError ? 'Network problem – please check your connection and try again.' : err.message) || 'Something went wrong.'; m.hidden = false;
    } finally { btn.classList.remove('is-loading'); btn.disabled = false; btn.removeAttribute('aria-busy'); }
  });
  $('#newBooking').addEventListener('click', () => {
    form.reset(); clearLoc(); state.key = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2) + '0000';
    $('#bookOk').hidden = true; form.hidden = false; toggleType(); toggleCity(); $('#f_name').focus();
  });

  /* ---- current location (only on button click; one-shot, never watched) ---- */
  const locMsg = $('#locMsg');
  function clearLoc() { state.lat = state.lng = null; $('#locPreview').hidden = true; $('#locMap').removeAttribute('src'); locMsg.textContent = ''; locMsg.className = 'loc-msg'; }
  $('#locClear').addEventListener('click', () => { clearLoc(); locMsg.textContent = 'Location removed. It will not be sent with your request.'; });
  $('#locBtn').addEventListener('click', () => {
    clearLoc();
    if (!('geolocation' in navigator)) { locMsg.className = 'loc-msg bad'; locMsg.textContent = 'Location is not available on this device or browser. Please type your full address above.'; return; }
    const btn = $('#locBtn'); btn.disabled = true; locMsg.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition((pos) => {
      btn.disabled = false;
      const { latitude: la, longitude: lo, accuracy } = pos.coords;
      state.lat = Math.round(la * 1e6) / 1e6; state.lng = Math.round(lo * 1e6) / 1e6;
      locMsg.className = 'loc-msg ok'; locMsg.textContent = 'Location captured. It will be sent with your request. Please still check your address above.';
      const d = 0.004; $('#locMap').src = `https://www.openstreetmap.org/export/embed.html?bbox=${lo - d * 1.6}%2C${la - d}%2C${lo + d * 1.6}%2C${la + d}&layer=mapnik&marker=${la}%2C${lo}`;
      $('#locLink').href = `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=17/${la}/${lo}`;
      $('#locCoords').textContent = `${state.lat.toFixed(5)}, ${state.lng.toFixed(5)}` + (accuracy ? ` (±${Math.round(accuracy)} m)` : '');
      $('#locPreview').hidden = false;
    }, (err) => {
      btn.disabled = false; locMsg.className = 'loc-msg bad';
      locMsg.textContent = err.code === 1 ? 'Location permission was denied. No problem – please type your full address and landmark instead.'
        : err.code === 3 ? 'Finding your location took too long. Please try again or type your address manually.'
        : 'We couldn’t detect your location. Please type your full address manually.';
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
})();
