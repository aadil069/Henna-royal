'use strict';
// Generates original, procedurally drawn henna-style SAMPLE artwork (SVG).
// These are illustrations, not photographs and not customer work.
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'img');
fs.mkdirSync(out, { recursive: true });

const rng = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const f = (n) => n.toFixed(1);
const petal = (L, W) => `M0,0C${f(W)},${f(-L * .3)} ${f(W)},${f(-L * .8)} 0,${f(-L)}C${f(-W)},${f(-L * .8)} ${f(-W)},${f(-L * .3)} 0,0Z`;
const circle = (cx, cy, r) => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"/>`;
const dot = (cx, cy, r) => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" class="d"/>`;
const ring = (cx, cy, r, n, L, W, off = 0, cls = '') => {
  let s = '';
  for (let i = 0; i < n; i++) s += `<path ${cls ? `class="${cls}" ` : ''}d="${petal(L, W)}" transform="translate(${f(cx)} ${f(cy)}) rotate(${f(360 / n * i + off)}) translate(0 ${f(-r)})"/>`;
  return s;
};
const dots = (cx, cy, r, n, d, off = 0) => {
  let s = '';
  for (let i = 0; i < n; i++) { const a = (Math.PI * 2 / n) * i + off; s += dot(cx + Math.cos(a) * r, cy + Math.sin(a) * r, d); }
  return s;
};
function mandala(cx, cy, R) {
  return [
    dot(cx, cy, R * .05), ring(cx, cy, R * .08, 8, R * .2, R * .07, 0, 'p'), circle(cx, cy, R * .32),
    ring(cx, cy, R * .32, 12, R * .22, R * .075, 15), dots(cx, cy, R * .58, 24, Math.max(1.4, R * .012)),
    circle(cx, cy, R * .6), ring(cx, cy, R * .6, 16, R * .26, R * .075), ring(cx, cy, R * .6, 16, R * .12, R * .035, 11.25, 'p'),
    circle(cx, cy, R * .9), ring(cx, cy, R * .9, 24, R * .1, R * .03), dots(cx, cy, R * .96, 36, Math.max(1.2, R * .01), .05),
  ].join('');
}
function paisley(x, y, s, rot, mir = 1) {
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)}) scale(${f(s * mir)} ${f(s)})">
<path d="M0,0C30,-50 90,-40 85,5C80,45 30,60 0,35C-12,18 -6,2 0,0Z"/>
<path d="M10,6C30,-22 62,-18 60,6C58,28 30,38 14,26"/>
<circle cx="44" cy="8" r="4" class="d"/><circle cx="28" cy="20" r="2.5" class="d"/><circle cx="62" cy="-8" r="2" class="d"/></g>`;
}
function vine(x0, y0, x1, y1, amp, waves, leaves, seed, leafL = 40) {
  const r = rng(seed), n = 90, pts = [];
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
  for (let i = 0; i <= n; i++) { const t = i / n, o = Math.sin(t * waves * Math.PI * 2) * amp; pts.push([x0 + dx * t + nx * o, y0 + dy * t + ny * o]); }
  let s = `<path d="M${pts.map((p) => f(p[0]) + ',' + f(p[1])).join('L')}"/>`;
  for (let k = 1; k <= leaves; k++) {
    const i = Math.max(1, Math.min(n - 1, Math.floor(k / (leaves + 1) * n)));
    const tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1];
    const ang = Math.atan2(ty, tx) * 180 / Math.PI, side = k % 2 ? -52 : 52, L = leafL * (0.75 + r() * .5);
    s += `<path d="${petal(L, L * .32)}" transform="translate(${f(pts[i][0])} ${f(pts[i][1])}) rotate(${f(ang + side + 90)})"/>`;
    s += `<path d="M0,${f(-L * .15)}L0,${f(-L * .8)}" transform="translate(${f(pts[i][0])} ${f(pts[i][1])}) rotate(${f(ang + side + 90)})" class="v"/>`;
    if (k % 3 === 0) s += dot(pts[i][0] + Math.cos((ang + 90 - side) * Math.PI / 180) * 14, pts[i][1] + Math.sin((ang + 90 - side) * Math.PI / 180) * 14, 3);
  }
  return s;
}
const hline = (x0, x1, y) => `<path d="M${x0},${y}L${x1},${y}"/>`;

const compositions = {
  bridal: (v) => v === 1
    ? mandala(400, 330, 230) + mandala(400, 800, 120) + paisley(130, 560, 1.2, -35) + paisley(670, 560, 1.2, 215, -1) + vine(70, 60, 70, 940, 26, 3, 14, 3) + vine(730, 60, 730, 940, 26, 3, 14, 5) + dots(400, 560, 60, 10, 3)
    : mandala(400, 500, 300) + paisley(110, 170, 1.1, 20) + paisley(690, 170, 1.1, 160, -1) + paisley(110, 860, 1.1, -20) + paisley(690, 860, 1.1, 200, -1) + vine(400, 40, 400, 180, 12, 2, 4, 9) + vine(400, 820, 400, 960, 12, 2, 4, 11),
  arabic: (v) => vine(50, 950, 750, 70, 100, 2.1, 9, 20 + v, 72) + vine(750, 960, 90, 120, v === 1 ? 70 : 110, 1.6, 7, 30 + v, 60) +
    mandala(v === 1 ? 600 : 220, v === 1 ? 250 : 760, 52) + mandala(v === 1 ? 190 : 640, v === 1 ? 740 : 230, 40) + paisley(v === 1 ? 640 : 120, 880, 1, -25) + dots(400, 500, 40, 8, 2.5),
  traditional: (v) => {
    let s = '';
    [140, 320, 500, 680, 860].forEach((y, i) => {
      s += hline(40, 760, y - 52) + hline(40, 760, y + 52);
      if ((i + v) % 2 === 0) for (let x = 100; x <= 700; x += 100) s += paisley(x - 38, y + 4, .8, -4, ((x / 100) % 2) ? 1 : -1) ;
      else { for (let x = 80; x <= 720; x += 80) s += `<path d="${petal(40, 14)}" transform="translate(${x} ${y + 38})"/><path d="${petal(40, 14)}" transform="translate(${x} ${y - 38}) rotate(180)"/>` + dot(x, y, 4) + circle(x, y, 12); }
    });
    return s;
  },
  engagement: (v) => circle(400, 420, 60) + circle(400, 420, 78) + circle(400, 420, 150) + ring(400, 420, 150, 20, 60, 20, v * 9) + ring(400, 420, 80, 10, 36, 14, 18, 'p') + dots(400, 420, 230, 40, 2.4) +
    vine(180, 760, 620, 760, 26, 2, 8, 40 + v, 44) + paisley(140, 700, .9, -150) + paisley(660, 700, .9, 330, -1) + vine(400, 640, 400, 900, 18, 1.5, 5, 50, 36),
  minimal: (v) => vine(v === 1 ? 120 : 680, 900, v === 1 ? 680 : 120, 120, 64, 1.5, 6, 60 + v, 52) + mandala(v === 1 ? 660 : 140, 140, 46) + dots(v === 1 ? 140 : 660, 880, 24, 7, 2.2),
  festival: (v) => {
    let s = ring(400, 520, 20, 8, 230, 80, 0) + ring(400, 520, 20, 8, 170, 62, 22.5) + ring(400, 520, 20, 8, 110, 44, 0, 'p') + mandala(400, 520, 40) + dots(400, 520, 340, 44, 2.6) + dots(400, 520, 360, 44, 1.6, .07);
    for (let x = 60; x <= 740; x += 56) s += `<path d="M${x},60q28,-34 56,0" transform="translate(${v === 1 ? 0 : 0} 0)"/><path d="M${x},940q28,34 56,0"/>`;
    return s;
  },
};

const wrap = (w, h, bg, body, stroke, accent, frame) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Sample henna design illustration">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg[0]}"/><stop offset="1" stop-color="${bg[1]}"/></linearGradient></defs>
<style>.p{fill:${stroke};fill-opacity:.18}.d{fill:${accent};stroke:none}.v{stroke-width:1.2;opacity:.8}</style>
<rect width="${w}" height="${h}" fill="url(#g)"/>
${frame ? `<rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="#C6A36A" stroke-opacity=".7" stroke-width="1.5"/>` : ''}
<g fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

const cats = Object.keys(compositions);
for (const c of cats) for (const v of [1, 2]) {
  fs.writeFileSync(path.join(out, `${c}-${v}.svg`), wrap(800, 1000, ['#EFE5D5', '#E2CDB0'], compositions[c](v), '#593B2C', '#35251F', true));
}

// Hero: deep brown with gold line-work, landscape.
const heroBody = mandala(1380, 520, 470) + mandala(1380, 520, 330).replace(/class="d"/g, 'class="d"') +
  vine(900, 1100, 1900, 80, 110, 2, 12, 77, 80) + paisley(1000, 200, 1.6, 15) + paisley(1800, 900, 1.6, 200, -1) + paisley(1180, 880, 1.2, -30) + dots(1380, 520, 560, 60, 3);
fs.writeFileSync(path.join(out, 'hero.svg'), wrap(1920, 1080, ['#35251F', '#2A1D18'], heroBody, '#C6A36A', '#C6A36A', false).replace('stroke-width="2.2"', 'stroke-width="1.6" stroke-opacity=".55"').replace('.p{fill:#C6A36A;fill-opacity:.18}', '.p{fill:#C6A36A;fill-opacity:.1}'));

// Open Graph image (SVG source; rendered to PNG by scripts/render-og.js when a browser is available).
const og = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
<rect width="1200" height="630" fill="#35251F"/>
<g fill="none" stroke="#C6A36A" stroke-opacity=".5" stroke-width="1.5" transform="translate(860 315) scale(.62) translate(-1380 -520)">${mandala(1380, 520, 470)}${vine(900, 1100, 1900, 80, 110, 2, 12, 77, 80)}</g>
<rect x="30" y="30" width="1140" height="570" fill="none" stroke="#C6A36A" stroke-opacity=".7"/>
<text x="80" y="290" font-family="Georgia, 'Times New Roman', serif" font-size="92" letter-spacing="8" fill="#F8F4EC">HENNA ROYALE</text>
<text x="84" y="350" font-family="Georgia, serif" font-size="34" font-style="italic" fill="#C6A36A">The Art of Mehendi</text>
<text x="84" y="430" font-family="Helvetica, Arial, sans-serif" font-size="24" letter-spacing="3" fill="#EFE5D5">BRIDAL &amp; CELEBRATION MEHENDI · LATUR · AUSA</text></svg>`;
fs.writeFileSync(path.join(out, 'og-image.svg'), og);
console.log('Generated', cats.length * 2 + 2, 'files in', out);
