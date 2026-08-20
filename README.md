# SkyPro Recency Form V2

Conversion & Recency Admission Form for **SkyPro Aviation Academy**. A public-facing React form collects a student's license, flight-hours, and document data; a Node/Express backend validates the submission, generates PDFs, emails them to admin and student, logs a row to Google Sheets, and archives the PDFs to Google Drive — all processed asynchronously so the student gets an instant response.

This file is the entry point/index. Full documentation for each half lives in:

- **[Frontend/frontend.md](Frontend/frontend.md)** — component tree, full field reference table, conditional-rendering map, per-file upload, auto-calculation logic, localStorage behavior, submission flow, error-scrolling and form-locking behaviour, known issues.
- **[Backend/backend.md](Backend/backend.md)** — API reference, upload directory and orphan sweep, Multer config, required-file matrix, queue mechanics and the terminal job registry, PDF pipeline, email attachment guard, the full 89-column Sheet map, environment variables, known issues.
- **[PLAN.md](PLAN.md)** — the reliability work these changes came out of: findings, phases, test plan, and what remains explicitly unverified.

---

## Flow

Documents upload **as the student picks them**, so the final submit carries no file bytes and
returns in well under a second.

```
┌──────────────────────┐   per file, on selection    ┌────────────────────────────┐
│    Frontend (SPA)     │ ──────────────────────────► │   Backend (Express API)     │
│  React 19 + Vite       │   POST /api/upload-file      │   server.js                  │
│  Tailwind CSS 4         │ ◄────────────────────────── │   → uploadDir (persistent)    │
│                          │   { fileId, mimetype }       │                                │
│                          │                              │                                │
│                          │   submit — JSON, no bytes    │                                │
│                          │ ──────────────────────────► │                                │
│                          │  POST /api/submit-…-final    │  (validates, enqueues)         │
│                          │ ◄────────────────────────── │                                │
│                          │        { jobId }             │                                │
└──────────────────────┘                              └─────────────┬────────────────┘
        ▲                                                            │ addJob()
        │ poll GET /api/job-status/:jobId  (1s × up to 300)          ▼
        │ → queued│processing│retrying│completed│failed│unknown      ┌──────────────────────┐
        └──────────────────────────────────────────────────────────│  queueService.js       │
                                                                     │  in-memory FIFO queue   │
                                                                     │  3 retries, backoff      │
                                                                     │  + terminal job registry  │
                                                                     └───────────┬──────────┘
                                                                                 │ processJob()
                    ┌────────────────────────────────────────────────────────────┼──────────────────────────────┐
                    ▼                                                            ▼                              ▼
     ┌───────────────────────────┐                    ┌───────────────────────────┐    ┌───────────────────────────┐
     │      pdfGenerator.js        │  ── 3 PDFs ──►     │      emailService.js        │    │      googleService.js       │
     │  PDFKit renders form data,   │                    │   Brevo Transactional API     │    │   Sheets API v4 appends       │
     │  pdf-lib appends uploaded     │                    │   → admin email (2 PDFs)       │    │   one 89-column row per        │
     │  docs/images (2-pass merge)    │                    │   → student email (1 PDF)       │    │   submission (A → CK)           │
     │  → returns skippedFiles         │                    │   20MB guard → skippedAttachments│    └───────────────────────────┘
     └──────────────┬────────────┘                    └───────────────────────────┘
                    │ mergedPdfPath / docsPdfPath
                    ▼
     ┌───────────────────────────┐      base64 PDF, HTTPS POST      ┌───────────────────────────┐
     │      driveService.js        │ ──────────────────────────────► │    App Scripts Code.js       │
     │  posts finished PDF(s) to     │                                  │    Google Apps Script,        │
     │  the Apps Script web app       │ ◄────────────────────────────── │    files into Drive under       │
     │  (failure here is non-fatal)    │  { fileId, folderId, folderUrl } │    <month>/<student name>/       │
     └───────────────────────────┘                                  └───────────────────────────┘
```

1. The student fills the multi-section form (`Frontend/src/form.jsx`). Each document uploads in the background the moment it is selected, showing its own progress bar and a ✓/✕ result. reCAPTCHA v2 is **active** and gates both the submit button and the backend.
2. On submit the frontend POSTs **JSON only** — form data plus a `{ fieldName: { fileId, mimetype, originalname } }` map — to `/api/submit-conversion-final`. The server re-checks that every referenced file is still on disk and still carries a mimetype, validates required fields/files (`getRequiredFiles()`, mirroring the frontend), and pushes the job onto an in-memory queue, replying instantly with a `jobId`.
3. The queue worker processes one job at a time: generates three PDFs, emails two to the admin and the merged one to the student, uploads the PDFs to Drive via an Apps Script bridge (non-critical), and appends a summary row to Google Sheets — then cleans up all temp files.
4. Failed steps retry up to 3 times with backoff. A job's terminal state (`completed` / `failed`) is recorded in a registry **before** it leaves the queue, so it stays observable for 30 minutes afterwards.
5. The frontend polls `/api/job-status/:jobId` for up to 5 minutes. **Success is gated solely on `"completed"`** — a job's absence, `unknown`, a timeout, or a network failure while polling are all errors, and none of them clears the student's data.

`POST /api/submit-conversion` (the original multipart route) is **retained unmodified** as the
rollback path — see [PLAN.md §8](PLAN.md).

---

## Repo Layout

```
Skypro Recency Form V2/
├── README.md              This file
├── PLAN.md                Reliability plan: findings, phases, test plan, unverified items
├── App Scripts Code.js    Google Apps Script web app (Drive upload target)
├── skypro.json             Google service-account key (see ⚠️ Security Notes)
├── Frontend/
│   ├── frontend.md          Frontend documentation
│   ├── src/
│   │   ├── main.jsx           React entry point
│   │   ├── App.jsx             Page shell (Hero + Form + Footer)
│   │   ├── form.jsx             Full multi-section admission form
│   │   ├── FormHeader.jsx        Title + instructions banner
│   │   ├── HeroSection.jsx        Landing/hero section
│   │   ├── ThankYouPopup.jsx       Post-submit confirmation modal
│   │   └── Footer.jsx               Site footer
│   ├── public/                Static assets served as-is
│   ├── dist/                  Production build output
│   └── vite.config.js         Vite + React + Tailwind plugin config
└── Backend/
    ├── backend.md            Backend documentation
    ├── server.js              Express app, routes, upload/validation logic, orphan sweep
    ├── previewPdf.js          Standalone PDF preview/testing script
    ├── test-converter.js      Ad-hoc test script
    ├── test-drive.js          Ad-hoc test script
    ├── services/
    │   ├── queueService.js     Job queue, terminal registry, Sheet row builder
    │   ├── pdfGenerator.js     Builds the submission PDFs (PDFKit/pdf-lib)
    │   ├── emailService.js     Brevo email sending (admin + student)
    │   ├── googleService.js    Appends rows to Google Sheets
    │   └── driveService.js     Uploads generated PDFs via Apps Script → Drive
    ├── assets/                header/footer images used in generated PDFs
    └── uploads/               local fallback upload dir (auto-swept after 6h)
```

---

## Quick Start

### Backend

```bash
cd Backend
npm install
```

Create `Backend/.env` (see the [environment variable table](#environment-variables) below), then:

```bash
npm start
```

Serves on `http://localhost:5000`. On boot it logs the resolved upload directory and whether
reCAPTCHA is enabled.

### Frontend

```bash
cd Frontend
npm install
```

Create `Frontend/.env` (see below), then:

```bash
npm run dev
```

---

## Environment Variables

| Variable | Required? | Used by | Purpose |
|---|---|---|---|
| `PORT` | Optional (defaults to `5000`) | Backend | HTTP port for the Express server |
| `UPLOAD_DIR` | Required in production | Backend | Upload/PDF working directory — the mounted Render persistent disk. Falls back to `Backend/uploads/` when unset |
| `NODE_ENV` | Optional | Backend | present in `.env`; not read anywhere in current code |
| `BREVO_API_KEY` | Required | Backend | Brevo Transactional Email API auth |
| `MAIL_FROM` | Required | Backend | From-address for admin + student emails |
| `ADMIN_EMAIL` | Required | Backend | Recipient of the admin notification email |
| `RECAPTCHA_SECRET_KEY` | **Required** | Backend | reCAPTCHA v2 server-side verification — **actively used**; without it the boot log reports `DISABLED ⚠️` |
| `MAX_FILE_SIZE_MB` | Unused currently | Backend | present in `.env`; the actual 2 MB cap is hardcoded in the Multer config |
| `ALLOWED_ORIGINS` | Unused currently | Backend | present in `.env`; CORS is currently wide-open (`cors()` with no options) |
| `SHEET_ID` | Required | Backend | Target Google Sheet ID for submission rows |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Required | Backend | Full service-account credentials JSON (single line) for Sheets API auth |
| `DRIVE_FOLDER_ID` | Required (in the Apps Script, not this repo's `.env`) | Google Apps Script | Root Drive folder for archived PDFs — hardcoded inside `App Scripts Code.js` |
| `APPS_SCRIPT_URL` | Required | Backend | URL of the deployed Apps Script web app that `driveService.js` POSTs PDFs to |
| `VITE_API_URL` | Required | Frontend | Base URL of the backend API |
| `VITE_RECAPTCHA_SITE_KEY` | **Required** | Frontend | reCAPTCHA v2 site key — the widget is active and gates the submit button |

---

## ⚠️ Deploying the Apps Script

`App Scripts Code.js` returns `folderId` and `folderUrl` so the Sheet's **Drive Upload** column can
hold a clickable link to the student's folder (which holds both `Conversion.pdf` and
`Documents.pdf`) rather than a single file.

**Editing the script does nothing to the live web app URL.** It must be redeployed as a
**new version**:

> Apps Script editor → **Deploy → Manage deployments** → edit the active deployment →
> **Version: New version** → **Deploy**

Keep the same deployment so `APPS_SCRIPT_URL` stays valid. Until this is done the script still
returns only `{ success, fileId }`, `folderUrl` is `undefined`, and the backend falls back to
writing `OK` in that column — never the string `"undefined"`.

---

## ⚠️ Security Notes

- **`skypro.json` at the repo root currently contains a live Google service-account private key in plaintext.** This is the same credential referenced by `GOOGLE_SERVICE_ACCOUNT_JSON` in `Backend/.env`. It is git-ignored, but it should be removed from the working tree and the key rotated in Google Cloud Console if it was ever pushed anywhere — treat any key that touched disk outside of `.env`/secrets storage as compromised.
- `Backend/.env` and `Frontend/.env` hold live secrets (Brevo API key, reCAPTCHA secret, service-account JSON, Sheet/Drive IDs) — never commit them; both are covered by `.gitignore`.
- **`POST /api/upload-file` has no file-type filter and no rate limiting.** Type enforcement is client-side plus a presence-only mimetype guard at submit. Arbitrary content can be written to `uploadDir` (never executed or served back, and swept after 6 hours).
- CORS is wide open — `ALLOWED_ORIGINS` is present in `.env` but unread.
- `Backend/uploads/` is a temp directory. Leftovers there mean either a failed job or a form the student never submitted; the hourly sweep clears anything older than 6 hours.

---

## Deployment

- **Frontend** — static Vite build (`npm run build` → `Frontend/dist/`) hosted on **Hostinger**, at `recency.skyproaviation.org`.
- **Backend** — deployed on **Render** as service `srv-d604grali9vc73an9igg`, **Starter** instance, **512 MB** RAM, with a **persistent disk mounted at `UPLOAD_DIR`**.
- **Apps Script** — deployed separately as a web app; see [Deploying the Apps Script](#️-deploying-the-apps-script) above. A backend deploy does **not** update it.
