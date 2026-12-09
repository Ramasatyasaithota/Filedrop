# FileDrop (Cloudflare version)

Large-file sharing with accounts, one-to-one sharing, groups, public links, offline support and in-app downloads. Works on phones, tablets and desktops, and can be installed as an app (PWA).

- **API + hosting:** one Cloudflare Worker (`src/`) serving `/api/*` and the React app
- **Files:** Cloudflare R2 (chunked multipart upload, Range downloads)
- **Database:** Cloudflare D1 (`migrations/`)
- **App:** React + Vite (`web/`), installable PWA with a service worker
- **CI/CD:** GitHub Actions (`.github/workflows/deploy.yml`)

## One-time setup

You need Node 20+, a free Cloudflare account, and a GitHub account.

```bash
npm install
npx wrangler login

# 1. Storage + database
npx wrangler r2 bucket create filedrop-files
npx wrangler d1 create filedrop-db
#    -> copy the printed database_id into wrangler.toml (database_id = "...")

# 2. Secret used to sign login tokens (paste any long random string when asked)
npx wrangler secret put JWT_SECRET

# 3. Create tables (runs 0001 and 0002), build the app, deploy
npm run db:remote
npm run deploy
```

Wrangler prints your live URL (https://filedrop.<your-subdomain>.workers.dev). Open it on your phone and laptop, create an account, and use "Add to Home Screen" / "Install app".

R2 note: enabling R2 asks for a payment method on your Cloudflare account, but the free allowance (10 GB, no download fees) is enough for personal use.

## Local development

```bash
cp .dev.vars.example .dev.vars     # set JWT_SECRET
npm run build                      # builds web/dist once (wrangler needs it)
npm run db:local
npm run dev:api                    # terminal 1  -> http://localhost:8787
npm run dev:web                    # terminal 2  -> http://localhost:5173 (hot reload)
```

The service worker only runs in the built app (`npm run build` + `npm run dev:api`), not in `dev:web`.

## Workflow: Person A sends a file to Person B

1. **A uploads.** A logs in, taps Upload, picks the file. It goes up in 8 MB parts, 4 at a time, and resumes if the connection drops. It appears in A's **Files** tab.
2. **A shares.** A taps Share on the file and chooses:
   - **Send to people:** type B's email (several allowed), add an optional message, and optionally tick "They can share it with others".
   - **Send to a group:** everyone in the group sees it.
   - **Public link:** for people without an account, with optional password, expiry, and download limit.
3. **B sees it.** B (logged in) gets the file in the **Shared** tab with a **New** badge on the nav, the sender's name, and A's message. The badge clears once B has looked at it.
4. **B downloads.** B taps Download. The file streams straight to B's device (resumable, any size). B can also "Save for offline" to keep a copy on the device.
5. **B shares onward (only if A allowed it).** If A ticked "They can share it with others", B sees a Share button on that file and can send it to other people or groups. B can revoke only the shares B made. B cannot create public links or delete the file. Only A can do those.
6. **A stays in control.** A can see everyone with access, remove anyone at any time, revoke links, and see who downloaded what in the **Activity** tab. Deleting the file removes it for everyone.

If B has no account yet, A gets "ask them to sign up first". A can send B a public link instead.

## Offline behaviour (what is and is not possible)

- The app opens with no internet (service worker) and shows the last known file lists.
- Uploads started offline are stored on the device and sent automatically when the connection returns. Half-finished uploads also resume after the app is closed.
- "Save for offline" keeps a file on the device; it can be downloaded with no connection (Offline tab).
- Sending a file to another person, or downloading a file that is not saved, needs internet. Offline device-to-device transfer (like Bluetooth or Wi-Fi Direct) is not possible from a web app; it would need a native mobile app later.

## Speed

- Uploads: 4 parallel 8 MB parts, per-part retry, resume. Files travel over Cloudflare's network, so they enter at the nearest data centre.
- Downloads: streamed from R2 through the Worker with Range support, so they start immediately, resume, and handle any size. R2 has no download fees.
- Possible later upgrades: larger parts and more parallelism on fast connections, direct-to-R2 presigned uploads, and parallel ranged downloads on desktop.

## GitHub workflow

1. Create a repo, push this folder to `main`.
2. Repo Settings > Secrets > Actions: add `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers" plus D1 and R2 edit) and `CLOUDFLARE_ACCOUNT_ID`.
3. Branches: `main` (live), `dev` (testing), `feature/xyz` (one per change) via pull requests. Every PR runs a build; every merge to `main` runs migrations and deploys.

## Features

- Sign up / log in, storage meter (5 GB default)
- Responsive: bottom tab bar on phones, sidebar and card grid on laptops and desktops
- Search, sort, rename, delete, auto-delete after N days
- Upload queue that keeps working across tabs, with retry and cancel
- Share with people (multiple emails, message, reshare permission), groups, and public links
- "Shared with me" inbox with New badges
- Groups with admin and member roles
- Activity log (uploads, shares, downloads, public downloads)
- Installable PWA, offline queue, offline copies

## Security notes

- Every download and share goes through a server-side permission check; the R2 bucket is never public.
- Download tickets expire after 2 minutes.
- Before going public, add: rate limiting on login (Cloudflare WAF rule), email verification / OTP, password reset, and move the token from localStorage to an HttpOnly cookie.
- Files are encrypted at rest by Cloudflare. True end-to-end encryption is a later "private vault" feature.

## Roadmap

Email OTP and Google sign-in, folders, image/video preview, push notifications for new shares, subscriptions (Stripe or Razorpay), AI smart search and malware scanning, a data pipeline for usage analytics, and a native mobile app.
