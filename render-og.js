// Optional: renders public/img/og-image.svg to og-image.png (needed by some social networks). Requires Chrome.
const { execFileSync } = require('child_process'); const path = require('path');
const svg = path.join(__dirname, '..', 'public', 'img', 'og-image.svg'), png = path.join(__dirname, '..', 'public', 'img', 'og-image.png');
execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--screenshot=${png}`, '--window-size=1200,630', 'file://' + svg], { stdio: 'inherit' });
