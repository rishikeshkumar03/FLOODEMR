# FloodGuard Relief Network — Project Documentation

This repository is organized into strictly two top-level folders:

- `render-app/` — Complete, self-contained Node.js + Express web application ready for GitHub and Render deployment.
- `project-docs/` — Offline documentation (`README.md`).

---

## Deploying `render-app/` on Render

1. Upload this repository to GitHub (or upload the contents of `render-app/` directly).
2. In Render, click **New + → Web Service** and connect your repository.
3. Configure the Web Service:
   - **Root Directory:** `render-app` *(if uploading the two-folder repo; leave blank if you uploaded only `render-app/` contents)*
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Add Environment Variables under **Environment**:
   - `TELEGRAM_BOT_TOKEN` — Bot token from `@BotFather`
   - `TELEGRAM_CHAT_ID` — Target Telegram rescue group chat ID (e.g., `-100...`)
   - `AUTH_SECRET` — Random secret string for signing NGO/donor login tokens
   *(Render sets `PORT` automatically; `server.js` uses `process.env.PORT || 3000`.)*
5. Click **Create Web Service**. Render will build and serve:
   - `/` (`index.html`) — Login-free Citizen SOS page with Auto-GPS, Dual Delivery status badges, and Offline Cellular SMS Backup
   - `/dashboard.html` — Live NGO & Rescue Dashboard (Leaflet.js map, KPIs, SSE + 4s polling), Donor Contribution Portal, and Mobile Number + Password Sign In / Create Account modal

---

## API Summary (`render-app/server.js`)

| Method & Path | Auth | Description |
|---|---|---|
| `GET /api/health` | Public | Diagnostics check returning `{ ok, server: "online", telegramConfigured }` without exposing secrets |
| `GET /api/stream` | Public | Server-Sent Events stream (`sos_created`, `sos_updated`, `donor_created`) |
| `GET /api/sos` | Public | Returns all active and resolved SOS alerts sorted newest-first |
| `POST /api/sos` | Public | Saves SOS to `data/db.json`, broadcasts to web dashboard, forwards Markdown alert to Telegram, and returns `{ ok, webSaved, telegramSent, telegramError, ...record }` |
| `POST /api/sos/:id/retry-telegram` | Public | Retries Telegram alert delivery for an existing SOS record |
| `PATCH /api/sos/:id` | Bearer Token | Updates SOS status between `Pending`, `NGO Dispatched`, and `Rescued & Verified` |
| `GET /api/donors` | Public | Lists all donor supply pledges sorted newest-first |
| `POST /api/donors` | Public | Publishes a new donor supply pledge |
| `POST /api/auth/register` | Public | Registers an NGO/donor account with 10-digit mobile number + user-chosen password |
| `POST /api/auth/login` | Public | Signs in with 10-digit mobile number + password and returns a signed session token |
| `GET /api/auth/me` | Bearer Token | Validates current session token and returns user profile |
