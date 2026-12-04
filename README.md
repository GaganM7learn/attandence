# NxGen — QR Student Registration & Host Acceptance System

A production-ready student event registration, cryptographic QR pass generation, atomic host verification, and Excel administration platform built with **React + Vite + Tailwind CSS**, **Vercel Serverless Functions**, **Supabase Auth**, and **Supabase PostgreSQL**.

---

## Key Features & Architecture

- **Public Student Portal (`/`)**:
  - Cyber-Emerald dark UI (`#0d1117`, `#10b981`, `#a3e635`) with lightweight HTML5 Canvas point-dot animation and moving dot grid.
  - Strict validation via Zod + React Hook Form (`name`, normalized `rollNumber`, `email`, exact `Section` `A`–`J` + `OTHER`, exact `Branch` `CSE`, `CSD+CCE`, `AI/ML`, `ECE`, `ICB`, `MECH`).
  - Unlimited registrations (zero artificial 53-student limit), enforced globally by PostgreSQL unique normalized roll constraints.
  - Cryptographically random 256-bit QR verification tokens (`crypto.randomBytes(32)`) — **only SHA-256 hashes** (`qr_token_hash`) are stored in PostgreSQL.
  - QR encodes only `${PUBLIC_USER_URL}/verify/<token>` (zero personal data inside QR codes), downloadable as crisp PNG (`nxgen-qr-<ROLL>.png`).
  - **Secure QR Recovery** without duplicate registrations: preserves existing QR on same browser when token matches hash, or issues a fresh replacement QR cross-device while rotating the database hash.
  - Subtle, keyboard-accessible, mobile-friendly top-right emerald star (`HostPortalStar`) opening `/host/login`.
- **Host Portal (`/host/login`, `/host/dashboard`, `/verify/:token`)**:
  - 30 separate host accounts (`host01@nxgen.in` through `host30@nxgen.in`) plus a separate `admin` account (`admin@nxgen.in`), provisioned via Supabase Admin APIs with unique temporary passwords.
  - Enforced first-login temporary password change before dashboard or scanner access is unlocked.
  - Camera QR scanner (`html5-qrcode`) with rear camera preference on mobile, camera selector, image scan fallback, and manual QR URL/token entry.
  - **Atomic Concurrent Acceptance**: PostgreSQL `accept_registration_atomic` RPC uses a row-locked `UPDATE ... WHERE status = 'PENDING'` so multiple hosts scanning the same QR simultaneously never double-accept; one succeeds and all concurrent duplicates receive `"THIS REGISTRATION HAS ALREADY BEEN ACCEPTED."`
- **Administration (`/host/dashboard` Admin Tab & `/admin`)**:
  - View all 30 host accounts, accepted counts, password status, and disable/re-enable individual hosts immediately.
  - View full acceptance audit trail (`acceptance_logs`).
  - Dynamically export all database rows to **`1.xlsx`** (`Student Registrations` worksheet) using `ExcelJS` with bold dark-emerald headers, frozen header row, column widths, and readable timestamps.
- **Database Security (Row Level Security)**:
  - RLS enabled across `registrations`, `host_profiles`, `acceptance_logs`, and `rate_limits`.
  - Public `anon` users have zero read/write access to student records.
  - All data operations execute server-side through Vercel `/api/*` functions using `SUPABASE_SERVICE_ROLE_KEY` after verifying the host's Supabase JWT and active role.

---

## Project Structure

```text
├── api/
│   ├── _lib/               # Server-only helpers (env, auth, crypto, rateLimit, supabase)
│   ├── admin/
│   │   ├── export-excel.ts # GET /api/admin/export-excel -> streams 1.xlsx (admin only)
│   │   └── hosts.ts        # GET/PATCH /api/admin/hosts (admin only)
│   ├── host/
│   │   ├── change-password.ts
│   │   ├── dashboard.ts    # GET /api/host/dashboard (paginated & indexed)
│   │   └── session.ts
│   ├── registrations/
│   │   ├── recover.ts      # POST /api/registrations/recover
│   │   └── register.ts     # POST /api/registrations/register
│   ├── verify/
│   │   └── [token].ts      # GET/POST /api/verify/:token (atomic RPC)
│   └── health.ts           # GET /api/health
├── scripts/
│   └── provision-hosts.mjs # Provisions admin + host01..host30@nxgen.in once into private CSV
├── shared/
│   └── validation.ts       # Shared Zod schemas, normalization, exact dropdown constants
├── src/
│   ├── components/         # CyberBackground, QrCameraScanner, HostPortalStar, ErrorBoundary
│   ├── lib/                # Browser Supabase anon client & retry-capable API client
│   └── pages/              # StudentRegisterPage, HostLoginPage, HostDashboardPage, VerifyPage
├── supabase/migrations/
│   ├── 001_initial_schema.sql
│   └── 002_rls_and_atomic_rpc.sql
├── tests/                  # Vitest validation, security, concurrency & ExcelJS integration suite
├── .env.example
├── .gitignore
└── vercel.json             # SPA rewrites + security/camera headers
```

---

## 1. Local Installation

```bash
npm install
```

*(On Windows PowerShell where script execution policy restricts `npm.ps1`, run `npm.cmd install`.)*

---

## 2. Supabase Setup & SQL Migrations

1. Create a new project in [Supabase](https://supabase.com/).
2. Open **SQL Editor** in the Supabase Dashboard (or use the Supabase CLI) and run the migration files **in order**:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rls_and_atomic_rpc.sql`
3. Copy your project credentials from **Project Settings → API**:
   - **Project URL** → `VITE_SUPABASE_URL`
   - **anon public key** → `VITE_SUPABASE_ANON_KEY`
   - **service_role secret key** → `SUPABASE_SERVICE_ROLE_KEY` *(server-only!)*

---

## 3. Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Fill in all variables:

| Variable | Visibility | Description |
|---|---|---|
| `VITE_SUPABASE_URL` | Frontend + Backend | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `VITE_SUPABASE_ANON_KEY` | Frontend + Backend | Public Supabase `anon` key (protected by RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only** | Supabase service-role key (NEVER prefix with `VITE_`) |
| `PUBLIC_USER_URL` | **Server-only** | Exact public Vercel URL for QR links (e.g. `https://nxgen-app.vercel.app`) — never `localhost` in production |
| `SESSION_SECRET` | **Server-only** | 32+ char random secret (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |

---

## 4. Provisioning the 30 Host Accounts & Admin Account

Run the provisioning script once after applying the SQL migrations and setting `.env`:

```bash
npm run provision:hosts
```

This script:
- Creates **`admin@nxgen.in`** (`role = 'admin'`) and **`host01@nxgen.in` through `host30@nxgen.in`** (`role = 'host'`) in Supabase Auth + `host_profiles`.
- Generates a **unique cryptographically random 16-character temporary password** for every account.
- Writes credentials **once** to `credentials/host-credentials.private.csv` (automatically gitignored).
- Sets `must_change_password = true` so every host/admin must set their own private password on first login.

### Host Account Setup Guide (For Event Team)
1. Distribute each host's individual email (`host01@nxgen.in` .. `host30@nxgen.in`) and unique temporary password privately—never share passwords across hosts.
2. Delete or move `credentials/host-credentials.private.csv` to an encrypted vault after distribution.
3. Have each host open `/host/login` (or click the subtle top-right star on `/`), sign in with their temporary password, and complete the mandatory **Temporary Password Rotation** prompt.
4. Keep `admin@nxgen.in` credentials strictly for event administrators (only admins can disable hosts or download `1.xlsx`).

*(If you intentionally need to rotate all temporary passwords and regenerate the CSV, run `node scripts/provision-hosts.mjs --reset-passwords`.)*

---

## 5. Local Development & Automated Testing

```bash
# Run automated unit, concurrency, security & ExcelJS tests
npm test

# Start Vite dev server + local /api/* serverless middleware
npm run dev

# Typecheck and production build
npm run build
```

---

## 6. Capacity & Reliability Notes

- **Simultaneous Traffic (1,000+ concurrent users)**:
  - Queries use PostgreSQL B-tree/functional indexes, `head: true` count queries, and server-side pagination (`pageSize <= 50`).
  - Atomic acceptance runs in a single PostgreSQL row-locked `UPDATE` statement (`accept_registration_atomic`).
  - Rate limiting uses PostgreSQL `check_rate_limit` across serverless instances.
- **Important Hosting Plan Reality**:
  - Actual sustained concurrency and database connection throughput depend on your **Vercel plan** (function concurrency/execution limits) and **Supabase plan** (compute size, Supavisor connection pooling, and API rate limits). Upgrading to **Supabase Pro + Vercel Pro** is recommended before running live events with 1,000+ simultaneous bursts.

---

## 7. Pushing to GitHub & Deploying to Vercel

### Push to GitHub
```bash
git init
git add .
git status   # Confirm .env and credentials/host-credentials.private.csv are NOT listed!
git commit -m "feat: initial NxGen QR registration and host acceptance platform"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

### Import into Vercel
1. Sign in to [Vercel](https://vercel.com/) and click **Add New → Project**.
2. Import your GitHub repository (`<YOUR_REPO>`).
3. Framework Preset: **Vite** (automatically uses `npm run build` and `dist` via `vercel.json`).
4. Add the 5 Environment Variables in **Settings → Environment Variables** (`Production`, `Preview`):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `PUBLIC_USER_URL` *(set temporarily, then update to your exact `https://<project>.vercel.app` URL and **Redeploy**)*
   - `SESSION_SECRET`
5. Click **Deploy**, verify your live `https://<project>.vercel.app` URL, confirm `PUBLIC_USER_URL` matches it identically (no trailing slash, no `localhost`), and redeploy once if updated.

---

## 8. Post-Deployment Production Verification Checklist

- [ ] `GET https://YOUR-DOMAIN.vercel.app/api/health` returns `{"ok":true,"database":"connected"}`.
- [ ] Student registration on `/` accepts valid submissions, rejects malformed emails, rejects duplicate roll numbers across spaces/casing, and displays QR pointing to `https://YOUR-DOMAIN.vercel.app/verify/...`.
- [ ] **Download QR as PNG** downloads a crisp readable PNG (`nxgen-qr-<ROLL>.png`).
- [ ] Refreshing `/host/login`, `/host/dashboard`, `/admin`, and `/verify/test` directly in the browser returns the SPA cleanly (no Vercel `404`).
- [ ] Direct anonymous query using `VITE_SUPABASE_ANON_KEY` to `/rest/v1/registrations` returns empty/denied under RLS.
- [ ] All 30 hosts (`host01@nxgen.in`–`host30@nxgen.in`) can sign in independently and are required to change temporary passwords on first sign-in.
- [ ] Incorrect password is rejected cleanly.
- [ ] Camera QR scanning works on mobile Chrome (Android) and iOS Safari, plus manual token fallback.
- [ ] Pressing **ACCEPT REGISTRATION** updates `PENDING` → `ACCEPTED` once; simultaneous scans from two phones return `"THIS REGISTRATION HAS ALREADY BEEN ACCEPTED."` to the second host.
- [ ] Ordinary hosts cannot open admin actions or download `/api/admin/export-excel` (`403 Forbidden`).
- [ ] Admin can disable an individual host account, see live logs, and download `1.xlsx` (`Student Registrations` sheet with frozen bold header).
#   a t t a n d e n c e  
 