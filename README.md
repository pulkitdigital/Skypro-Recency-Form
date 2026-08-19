# SkyPro Recency Form V2

Conversion & Recency Admission Form for **SkyPro Aviation Academy**. A public-facing React form collects a student's license, flight-hours, and document data; a Node/Express backend validates the submission, generates PDFs, emails them to admin and student, logs a row to Google Sheets, and archives the PDFs to Google Drive — all processed asynchronously so the student gets an instant response.

This file is the entry point/index. Full documentation for each half lives in:

- **[Frontend/frontend.md](Frontend/frontend.md)** — component tree, full field reference table, conditional-rendering map, auto-calculation logic, localStorage behavior, submission flow, known issues.
- **[Backend/backend.md](Backend/backend.md)** — API reference, Multer config, required-file matrix, queue mechanics, PDF pipeline, Sheet column map, environment variables, known issues.

---

## Flow

```
┌──────────────────────┐        multipart/form-data          ┌──────────────────────────┐
│    Frontend (SPA)     │  ────────────────────────────────►  │   Backend (Express API)    │
│  React 19 + Vite       │       POST /api/submit-conversion    │   server.js                 │
│  Tailwind CSS 4         │  ◄────────────────────────────────  │   (validates, enqueues)      │
└──────────────────────┘         { success, jobId }           └─────────────┬────────────────┘
        ▲                                                                    │ addJob()
        │ poll GET /api/queue-status (1s × up to 60)                         ▼
        │                                                     ┌────────────────────────────┐
        └─────────────────────────────────────────────────────│   queueService.js            │
                                                                │   in-memory FIFO job queue     │
                                                                │   3 retries, backoff, blocking  │
                                                                └───────────────┬────────────────┘
                                                                                │ processJob()
                        ┌───────────────────────────────────────────────────────┼───────────────────────────────────┐
                        ▼                                                       ▼                                   ▼
         ┌───────────────────────────┐                       ┌───────────────────────────┐       ┌───────────────────────────┐
         │      pdfGenerator.js        │                       │      emailService.js        │       │      googleService.js       │
         │  PDFKit renders form data,   │  ── 3 PDFs feed ──►   │   Brevo Transactional API     │       │   Sheets API v4 appends       │
         │  pdf-lib appends uploaded     │                       │   → admin email (2 PDFs)       │       │   one row per submission        │
         │  docs/images (2-pass merge)    │                       │   → student email (1 PDF)       │       └───────────────────────────┘
         └──────────────┬────────────┘                       └───────────────────────────┘
                        │ mergedPdfPath / docsPdfPath
                        ▼
         ┌───────────────────────────┐         base64 PDF, HTTPS POST         ┌───────────────────────────┐
         │      driveService.js        │  ────────────────────────────────►    │    App Scripts Code.js       │
         │  posts finished PDF(s) to     │                                       │    Google Apps Script,        │
         │  the Apps Script web app       │  ◄────────────────────────────────    │    files into Drive under       │
         │  (failure here is non-fatal)    │              { fileId }               │    <month>/<student name>/       │
         └───────────────────────────┘                                       └───────────────────────────┘
```

1. The student fills the multi-section form (`Frontend/src/form.jsx`) and submits with attached documents/images. reCAPTCHA is wired into the code but currently disabled end-to-end (frontend never sends a token, backend's check always returns `true` — see Security Notes).
2. `server.js` validates required fields/files (`getRequiredFiles()`, mirroring the frontend's own required-file logic) and pushes the job onto an in-memory queue, replying instantly with a `jobId` so the browser isn't blocked on PDF/email work.
3. The queue worker processes one job at a time: generates three PDFs, emails two of them to the admin and one (the merged form+docs PDF) to the student, uploads the PDF(s) to Google Drive via an Apps Script bridge (non-critical if it fails), and appends a summary row to Google Sheets — then cleans up all temp files.
4. Failed steps are retried up to 3 times with backoff; a job permanently fails after that.
5. The frontend polls `/api/queue-status` for up to 60 seconds to detect completion before showing the Thank You popup.

See [Backend/backend.md](Backend/backend.md) for the full mechanics (retry timing, cleanup semantics, the three-PDF pipeline) and [Frontend/frontend.md](Frontend/frontend.md) for the polling loop's exact behavior.

---

## Repo Layout

```
Skypro Recency Form V2/
├── README.md              This file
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
    ├── server.js              Express app, routes, upload/validation logic
    ├── previewPdf.js          Standalone PDF preview/testing script
    ├── test-converter.js      Ad-hoc test script
    ├── test-drive.js          Ad-hoc test script
    ├── services/
    │   ├── queueService.js     In-memory background job queue + retries
    │   ├── pdfGenerator.js     Builds the submission PDFs (PDFKit/pdf-lib)
    │   ├── emailService.js     Brevo email sending (admin + student)
    │   ├── googleService.js    Appends rows to Google Sheets
    │   └── driveService.js     Uploads generated PDFs via Apps Script → Drive
    ├── assets/                header/footer images used in generated PDFs
    └── uploads/               temp storage for incoming files (auto-cleaned)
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
npm start        # node server.js — http://localhost:5000
```

### Frontend

```bash
cd Frontend
npm install
```

Create `Frontend/.env` (see below), then:

```bash
npm run dev       # Vite dev server
```

---

## Environment Variables

| Variable | Required? | Used by | Purpose |
|---|---|---|---|
| `PORT` | Optional (defaults to `5000`) | Backend | HTTP port for the Express server |
| `NODE_ENV` | Optional | Backend | present in `.env`; not read anywhere in current code |
| `BREVO_API_KEY` | Required | Backend | Brevo Transactional Email API auth |
| `MAIL_FROM` | Required | Backend | From-address for admin + student emails |
| `ADMIN_EMAIL` | Required | Backend | Recipient of the admin notification email |
| `RECAPTCHA_SECRET_KEY` | Unused currently | Backend | reCAPTCHA v2 server-side verification — the check is hard-disabled, see Security Notes |
| `MAX_FILE_SIZE_MB` | Unused currently | Backend | present in `.env`; the actual 2 MB cap is hardcoded in `server.js`'s Multer config |
| `ALLOWED_ORIGINS` | Unused currently | Backend | present in `.env`; CORS is currently wide-open (`cors()` with no options) |
| `SHEET_ID` | Required | Backend | Target Google Sheet ID for submission rows |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Required | Backend | Full service-account credentials JSON (single line) for Sheets API auth |
| `DRIVE_FOLDER_ID` | Required (in the Apps Script, not this repo's `.env`) | Google Apps Script | Root Drive folder for archived PDFs — hardcoded inside `App Scripts Code.js`, not read from `Backend/.env` |
| `APPS_SCRIPT_URL` | Required | Backend | URL of the deployed Apps Script web app that `driveService.js` POSTs PDFs to |
| `VITE_API_URL` | Required | Frontend | Base URL of the backend API |
| `VITE_RECAPTCHA_SITE_KEY` | Unused currently | Frontend | reCAPTCHA v2 site key — the widget is currently commented out of `form.jsx`, see Security Notes |

---

## ⚠️ Security Notes

- **`skypro.json` at the repo root currently contains a live Google service-account private key in plaintext.** This is the same credential referenced by `GOOGLE_SERVICE_ACCOUNT_JSON` in `Backend/.env`. It should be removed from the working tree (or at minimum git-ignored) and the key should be rotated in Google Cloud Console if it was ever pushed anywhere — treat any key that touched disk outside of `.env`/secrets storage as compromised.
- `Backend/.env` and `Frontend/.env` hold live secrets (Brevo API key, reCAPTCHA secret, service-account JSON, Sheet/Drive IDs) — never commit them; both are already covered by their local `.gitignore`.
- The reCAPTCHA check in `server.js` is currently **hard-disabled** (`verifyRecaptcha` always returns `true`) — re-enable it before going to production.
- `Backend/uploads/` contains leftover PDFs from prior runs/tests; the queue is supposed to clean these up after processing, so leftovers here likely indicate failed jobs worth checking.

---

## Deployment

- **Frontend** — static Vite build (`npm run build` → `Frontend/dist/`) hosted on **Hostinger**.
- **Backend** — deployed on **Render** as service `srv-d604grali9vc73an9igg`, **Starter** instance, **512 MB** RAM.
