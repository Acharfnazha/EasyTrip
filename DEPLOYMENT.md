# Putting EasyTrip online (free)

EasyTrip runs online on two free services, with no credit card:

| Part | Service | Plan |
|---|---|---|
| Website, API, login, emails, background jobs | **Vercel** | Hobby (free, personal and non-commercial use) |
| Database (users, stays, bookings, sessions, uploaded photos) | **TiDB Cloud** (works like MySQL) | Starter (free) |
| Verification code emails | Your **Gmail** account, as today | Free |
| Google sign-in | Your **Google Cloud** OAuth client, as today | Free |

```
Visitor ──HTTPS──▶ Vercel CDN ── css/js/images in public/ (served directly)
                      │
                      └─ every other address ─▶ Vercel Function (api/index.js → server/app.js, Express)
                                                   ├─ TiDB Cloud (MySQL protocol, TLS, port 4000)
                                                   ├─ Gmail SMTP (smtp.gmail.com:465, TLS)
                                                   └─ Google OAuth (accounts.google.com)
Vercel Cron ── once a day ─▶ /api/cron/daily (clean-up, reminders, retries)
GitHub ── every push to main ─▶ Vercel builds and publishes the new version
```

On your computer nothing changes: `npm start` still uses your local MySQL, `http://localhost:3000`,
and the photos in `public/assets/images/uploads` and `private/`.

---

## What was changed for the cloud, and why

| Problem on Vercel | What the site does now |
|---|---|
| A Vercel function has no disk that survives (read-only, wiped after each request) | Uploaded photos go into a new `stored_files` table (`STORAGE_DRIVER=database`, automatic on Vercel). Locally they stay on disk. |
| No server that stays on, so `setInterval` jobs don't run | Emails are sent right after each request (`waitUntil`), due jobs run on visits (at most once a minute), and Vercel Cron calls `/api/cron/daily` once a day. |
| Cloud databases need encrypted connections | `DB_SSL=true` (automatic on Vercel); idle connections are closed before TiDB drops them. |
| Requests above 4.5 MB are refused | The identity pages shrink photos in the browser only when they are bigger than that together. |
| The function may be at most 250 MB | `vercel.json` keeps only the Linux files the site uses (about 150 MB). `.npmrc` stops the 300+ MB GPU download of onnxruntime. |
| `localhost` in the Google callback and the emails | `SITE_URL` (and optionally `GOOGLE_REDIRECT_URI`) set the online address; empty means localhost, as before. |

---

## Step 1: Make the free database (TiDB Cloud), about 5 minutes

1. Go to <https://tidbcloud.com> and sign up (with Google or GitHub, or an email). No card is needed.
2. Click **Create Cluster**, choose **Starter** (free). Pick the region **AWS Frankfurt (eu-central-1)**
   (the closest one to Lebanon). Name it `easytrip`. Click **Create**.
3. When it is ready, click **Connect** (top right):
   - "Connect With": **General**.
   - Click **Generate Password** and copy the password now (it is shown once).
   - Note the **Host** (like `gateway01.eu-central-1.prod.aws.tidbcloud.com`), the **Port** (`4000`)
     and the **User** (like `2xYzAbC.root`).

## Step 2: Copy your local data to TiDB (on your computer)

In the project folder:

```powershell
npm run migrate
```

```powershell
npm run cloud-env
```

This makes **`.env.cloud`** (never committed: `.gitignore` ignores it). It already has your Gmail and
Google settings, new random `SESSION_SECRET` and `CRON_SECRET`, and the `DATA_ENCRYPTION_KEY` that
your identity photos are encrypted with. Open it and fill in `DB_HOST`, `DB_USER`, `DB_PASSWORD`
from step 1 (leave `SITE_URL` empty for now). Then:

```powershell
npm run copy-to-cloud
```

It copies every table exactly (columns, keys, foreign keys, checks), every row (not the login
sessions), runs the upgrades, copies your uploaded photos, and checks that every table has the same
number of rows online. Your local database is only read. If the cloud database already has users,
it stops; `npm run copy-to-cloud -- --replace` overwrites it.

## Step 3: Put the site on Vercel, about 5 minutes

1. Go to <https://vercel.com/signup>, choose **Hobby**, and **Continue with GitHub**. Allow Vercel to
   see the `EasyTrip` repository.
2. **Add New… → Project → Import** `Acharfnazha/EasyTrip`.
3. Leave **Framework Preset: Other** and **Root Directory: ./** (they come from `vercel.json`).
4. Open **Environment Variables**. Open `.env.cloud` in Notepad, select everything, copy, and paste it
   into the first **Key** box: Vercel splits it into one variable per line.
5. Click **Deploy**. The first build downloads the identity models (about 1 minute).
6. When it says "Congratulations", copy the address, for example `https://easytrip-xxxx.vercel.app`.
7. **Settings → Environment Variables**: set `SITE_URL` to that address (no `/` at the end).
   **Deployments → ⋯ → Redeploy**, so the new value is used.
8. Optional, faster: **Settings → Functions → Function Region → Frankfurt (fra1)**, the same region as
   the database, then redeploy.

From now on, every `git push` to `main` publishes the site again automatically. A push to another
branch makes a separate preview address and does not touch the live site.

## Step 4: Google sign-in online (Google Cloud Console)

1. Open <https://console.cloud.google.com/apis/credentials> with the Google account that made the
   OAuth client, and click your **OAuth 2.0 Client ID** (type "Web application").
2. **Authorized JavaScript origins → Add URI**: `https://easytrip-xxxx.vercel.app`
3. **Authorized redirect URIs → Add URI**: `https://easytrip-xxxx.vercel.app/api/auth/google/callback`
   Keep `http://localhost:3000/api/auth/google/callback` too, so sign-in keeps working on your computer.
4. **Save**. It can take 5 minutes (sometimes longer) to work.
5. **Google Auth Platform → Audience** (or "OAuth consent screen"): if the app is in **Testing**, only
   the test users listed there can sign in. Click **Publish app** to let everyone sign in. The site
   only asks for name and email (`openid email profile`), so Google doesn't need to review it.

If Google shows `redirect_uri_mismatch`, the address in step 3 doesn't match `SITE_URL` exactly
(https, no `www`, no `/` at the end).

## Step 5: Check that everything works

1. Open `https://easytrip-xxxx.vercel.app/api/health`. It should show
   `{"ok":true,"database":"up","models":"installed"}`.
2. Register with a real email address. The 6-digit code should arrive within a minute (look in
   Spam the first time). Enter it.
3. Log out, log in again with the password and the new code.
4. Log in with Google.
5. Log in as your admin account and open the admin pages.

## Gmail on Vercel

Vercel lets functions send email on ports 465 and 587 (only port 25 is blocked), so the existing
Gmail sending works unchanged: `GMAIL_USER` and `GMAIL_APP_PASSWORD` (a 16-letter app password from
<https://myaccount.google.com/apppasswords>; the account needs 2-Step Verification). Gmail allows
about **500 emails a day**. Google may email you once about a sign-in from a new place (Vercel's
servers): that is expected.

If Gmail ever refuses (for example after you change the Google password, which cancels app passwords),
make a new app password and update it in Vercel. To use another provider instead, set `SMTP_HOST`,
`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `EMAIL_FROM` (for example Brevo, 300 free emails a day).

## Keeping secrets safe

- Secrets live only in `.env` (your computer), `.env.cloud` (your computer) and Vercel's
  Environment Variables (encrypted). None of them is in Git or in the pages sent to visitors.
- No secret was ever committed to this repository (the whole history was checked: the only matches
  are the placeholder `xxxx xxxx xxxx xxxx` in an old guide).
- In production the site never prints login codes in its logs.
- **If a secret leaks**, change it and update it in Vercel, then redeploy:
  - Gmail app password: delete it at <https://myaccount.google.com/apppasswords>, make a new one.
  - Google client secret: Credentials → your client → **Add secret**, then disable the old one.
  - TiDB password: Connect → **Reset Password**.
  - `SESSION_SECRET` / `CRON_SECRET`: any new long random value (everyone is logged out).
  - Never change `DATA_ENCRYPTION_KEY`: the stored identity photos could no longer be read.

## Security settings in production

- **HTTPS** everywhere (Vercel's certificate), and `Strict-Transport-Security`.
- **Session cookie**: `Secure`, `HttpOnly`, `SameSite=Lax`, 2 hours (1 hour for admins), stored in
  the database, so it survives restarts and new deployments.
- **CORS**: the pages and the API are on the same address, so no cross-site access is opened
  (no `Access-Control-Allow-Origin` header). This is the safest setting.
- **Codes**: 6 digits, valid 10 minutes, kept only as an HMAC fingerprint, 5 wrong tries at most,
  5 codes per login at most, 60 seconds between codes.
- **Rate limits** on login, registration, codes, messages and scans. On Vercel each running copy of
  the function counts on its own; the account lock after wrong passwords and the code limits are
  stored in the database and apply everywhere.
- Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` on pages and files.

## Free-plan limits

**Vercel Hobby** (personal, non-commercial use only):
- 100 GB of data transfer and 1,000,000 function calls a month; 4 hours of active CPU a month.
- Each request: at most 300 seconds, 2 GB memory, 1 CPU; at most 4.5 MB sent or received.
- Cron jobs at most once a day (at a random minute within the chosen hour).
- If a limit is reached, Vercel pauses the site until the next month. It never charges you.
- The first visit after a quiet period takes a few seconds longer (the function starts).

**TiDB Cloud Starter** (per cluster, up to 5 free clusters):
- 5 GiB of data, 50 million "Request Units" a month (plenty for this site), 400 connections.
- If the free amount is used up, new connections are refused until the next month. Without a card
  and a spending limit, nothing is ever charged.

**Gmail**: about 500 emails a day. **Google sign-in**: free.

## Monthly cost

| Service | Cost |
|---|---|
| Vercel Hobby | $0 |
| TiDB Cloud Starter | $0 |
| Gmail SMTP | $0 |
| Google OAuth | $0 |
| **Total** | **$0** |

## If something goes wrong

| What you see | What to do |
|---|---|
| Build fails at "Identity verification models" | A model website was slow. Click **Redeploy**. (Setting `ALLOW_MISSING_MODELS=true` lets the build pass without them, but then documents are read by Tesseract only and the face check is skipped.) |
| Build fails at "Database upgrades" | Check `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` in Vercel. The old version stays online meanwhile. |
| `/api/health` says `"database":"down"` | Same as above; also check that the TiDB cluster isn't paused for the month (TiDB → cluster → Overview). |
| The code email never arrives | Vercel → project → **Logs**, search for "could not be sent". Usually a wrong or cancelled Gmail app password. |
| `redirect_uri_mismatch` from Google | Step 4: the redirect address must be exactly `SITE_URL` + `/api/auth/google/callback`. |
| "Your session has ended" after a redeploy | It shouldn't happen: sessions are in the database. Check that `SESSION_SECRET` didn't change. |

## On your computer after this change

Run `npm run migrate` once (it adds the empty `stored_files` table), then `npm start` as usual.

## Useful commands

| Command | What it does |
|---|---|
| `npm run cloud-env` | Makes or updates `.env.cloud` (safe to run again) |
| `npm run copy-to-cloud` | Copies the local database and photos to the cloud database |
| `npm run vercel-build` | What Vercel runs before each deployment (models, database upgrades) |
