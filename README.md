# HENNA ROYALE – The Art of Mehendi

Luxury mehendi business website with online appointment requests, location sharing and a secure admin dashboard.
Zero npm dependencies: Node.js ≥ 22.5 (uses built-in `node:sqlite`, `node:http`, `crypto`).

## Run
```bash
npm run create-admin     # prompts for owner email + password (min 10 chars, letters+numbers)
npm start                # http://localhost:3000   (admin: /admin)
npm test                 # API test suite
```
Copy `.env.example` to `.env` to configure. There is **no default admin password** and no public admin registration.
Alternatively set `ADMIN_EMAIL` / `ADMIN_PASSWORD` once for first boot, then remove the password.

## What you must still supply (editable in Admin → Settings / Packages / Gallery)
Owner contact name, phone, WhatsApp, email, Instagram username, studio address, real prices, real photographs.
Until supplied the site shows "Details coming soon" / "Contact for Pricing" and sample illustrations (labelled "Sample").
Structured data (JSON-LD) only includes details that have been entered; it never contains an invented address.

## Database
SQLite file in `DATA_DIR` (default `./data`) – bookings, services, packages, gallery_images, admins, sessions, settings,
notification_log. **Back up `DATA_DIR`** (database + uploaded photos). Hosting needs a persistent disk.
PostgreSQL: not wired in – no Postgres driver was installable in the build environment. `db/schema.sqlite.sql` is plain SQL
and ports easily; the data-access code is in `server.js`/`lib/db.js`.

## Notifications (optional; bookings always save)
Set credentials in the server environment (see `.env.example`), then enable and set recipients in Admin → Settings.
Email uses Resend; WhatsApp uses the Meta WhatsApp Business Cloud API (business-initiated messages need approved templates).
These integrations are written but **untested against the live services** – send a test booking after configuring and check
the "Notifications" section of the booking (shows sent / failed / skipped).

## Security notes
Passwords hashed with scrypt; random session tokens stored hashed, HttpOnly + SameSite=Strict cookies; login rate limiting;
CSRF header + origin check; strict CSP; parameterised SQL; uploads validated by file signature. Run behind HTTPS and set
`TRUST_PROXY=1`. Customer GPS coordinates are captured once, only after the button click, and saved only if shared.
