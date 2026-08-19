# Backend — SkyPro Recency Form V2

Express API that accepts the Conversion & Recency form submission, generates PDFs, emails them, archives them to Drive, and logs a row to Google Sheets — all in a background job queue so the HTTP request returns immediately.

## Stack & Service Responsibilities

| Module | Responsibility |
|---|---|
| `server.js` | Express app, CORS, Multer upload config, `/api/submit-conversion` route (validation + enqueue), `/api/queue-status`, `/health` |
| `services/queueService.js` | In-memory FIFO job queue with retry/backoff; orchestrates PDF → email → Drive → Sheets per job; builds the Google Sheet row |
| `services/pdfGenerator.js` | Renders the form-data PDF with PDFKit, then uses pdf-lib to append uploaded documents/images into a docs-only PDF and a merged PDF |
| `services/emailService.js` | Sends the admin and student emails via the Brevo Transactional Email API, with attachments built from the three generated PDFs |
| `services/googleService.js` | Appends a row to the Google Sheet via the Sheets API v4 (service-account auth) |
| `services/driveService.js` | Uploads a finished PDF to Google Drive by POSTing base64 content to an external Google Apps Script web app (`App Scripts Code.js` at the repo root) |

## API Reference

### `POST /api/submit-conversion`

- **Request**: `multipart/form-data`. Body fields are the form's state keys (see `Frontend/frontend.md`) plus JSON-stringified `dgcaExams`, `sortieRows`, `dgcaExamDetails`; files are attached under the field names listed in the Multer `fields` array below.
- **Response `200`**:
  ```json
  { "success": true, "message": "Form submitted successfully! Processing in background.", "jobId": "job-<timestamp>-<rand>", "info": "You will receive a confirmation email shortly." }
  ```
- **Response `400`**: `{ "error": "Full name is required." }` or `{ "error": "Missing required files: <comma-separated list>" }`.
- **Response `500`**: `{ "error": "<exception message>" }`.

### `GET /api/queue-status`

- **Response `200`**:
  ```json
  {
    "queueLength": 2,
    "isProcessing": true,
    "maxQueueSize": 50,
    "jobs": [
      { "id": "job-...", "status": "pending|processing|retrying|failed", "attempts": 1, "createdAt": "...", "studentName": "John Doe" }
    ]
  }
  ```
  Note: a `"completed"` status is set internally but is **never observable here** — see Known Issues.

### `GET /health`

- **Response `200`**: `{ "status": "OK", "timestamp": "<ISO string>" }`.

### `GET /`

- **Response `200`**: plain-text liveness string, no JSON.

## Multer Configuration

- **Storage**: `multer.diskStorage`, destination `Backend/uploads/` (created on boot if missing).
- **Filename pattern**: `${Date.now()}-${safeName}`, where `safeName` strips everything except `[a-zA-Z0-9._-]` from the original filename.
- **Limit**: `fileSize: 2 * 1024 * 1024` (2 MB) per file — enforced by Multer itself, independent of the frontend's own 2 MB check.
- **`fields` array**: one entry per upload field (`passportPhoto`, `studentSignature`, `finalSignature`, `foreignLicense`, `ca40IR`, `signalReceptionTest`, `c172CheckrideStatement`, `c172FlightReview`, `pic100Statement`, `crossCountry300Statement`, `picCrossCountryStatement`, `instrumentTimeStatement`, `medicalAssessment`, the six `dgcaExam_<key>` fields, `rtrCertificate`, `frtolCertificate`, `policeVerification`, `marksheet10`, `marksheet12`, `splDocument`, `nameChangeCertificate`), each `maxCount: 1`.
- Multer performs **no dimension checks** — the 413×531 / 300×150 pixel requirements are enforced only client-side (see Known Issues).

## `getRequiredFiles(formData)` — Required-File Matrix

Base set, always required:

```
passportPhoto, foreignLicense, studentSignature, finalSignature,
pic100Statement, crossCountry300Statement, picCrossCountryStatement,
instrumentTimeStatement, medicalAssessment, rtrCertificate,
frtolCertificate, policeVerification, marksheet10, marksheet12
```

Conditionally added:

| Condition | Adds |
|---|---|
| `last6MonthsAvailable === "Yes" && irCheckGiven === "Yes"` | `ca40IR`; and if also `signalReception === "Yes"` → `signalReceptionTest` |
| `commercialCheckride === "C172"` | `c172CheckrideStatement` |
| `commercialCheckride !== "C172" && c172PICOption === "flightReview"` | `c172FlightReview` — **this branch is dead code**, see Known Issues |
| `hasSPL === "Yes"` | `splDocument` |
| `nameChangeProcessed === "Yes"` | `nameChangeCertificate` |
| for every entry in `dgcaExamDetails[]` | `dgcaExam_<exam>` |

This list is diffed against the uploaded field names; anything missing produces the `400` response above.

## `queueService.js` — Queue Mechanics

- **Storage**: plain in-memory array `jobQueue`, no external broker (Redis, etc.) — state is lost on process restart.
- **`MAX_QUEUE_SIZE = 50`** — `addJob` throws synchronously if the queue is already full, which surfaces as the `500` error path in `server.js`.
- **Processing**: single `processQueue()` loop, guarded by an `isProcessing` flag so only one instance ever runs; triggered via `setImmediate` the first time a job is added while idle.
- **Retry**: up to **3 attempts** per job. On failure, `wait = Math.min(attempts * 5000, 30000)` ms, the job is moved to the back of the queue (`jobQueue.push(jobQueue.shift())`), and **the entire queue processor blocks on `await delay(wait)`** before continuing — no other job in the queue can be processed while one job is in its retry backoff window.
- **Cleanup semantics**:
  - **Success**: after PDF generation, emails, Drive upload, and the Sheet append all complete, all three generated PDFs (`formPdfPath`, `docsPdfPath`, `mergedPdfPath`) *and* every uploaded temp file are deleted.
  - **Permanent failure** (3rd attempt exhausted): only the originally **uploaded** files are cleaned up (`job.data.uploadedFiles`). Any PDFs that were generated during a failed attempt are **not** cleaned up — see Known Issues.
- **Drive upload failures are non-critical**: caught locally inside `processJob` and only logged; they do not fail or retry the job.

## `pdfGenerator.js` — PDF Pipeline

Three output files are produced per submission, all under `Backend/uploads/`:

| Path | Contents | Goes to |
|---|---|---|
| `formPdfPath` (`*-Form-Only.pdf`) | The rendered form data only (PDFKit) | Admin email, attachment 1 |
| `docsPdfPath` (`*-Docs-Only.pdf`) | Uploaded images + PDFs only, no form data (pdf-lib) — only produced if there are any extra uploads | Admin email, attachment 2 (omitted if no extras) |
| `mergedPdfPath` (`*-Conversion.pdf`) | Form PDF + all uploaded images/PDFs appended | Student email, the only attachment |

**`EMBED_FIELDS = ["passportPhoto", "studentSignature", "finalSignature"]`** — these three are drawn directly into the form PDF's own layout (photo/signature boxes) and are excluded from the "extra documents" set so they aren't duplicated as appended pages.

**Two-pass pdf-lib merge**: after the PDFKit form-only PDF is finalized (`stream.on("finish")`):
1. All non-embedded image uploads are first rendered into a single temporary "images" PDF (`buildImagesTempPdf`, one A4 page per image, PDFKit again), so images and PDFs can be merged through the same pdf-lib code path.
2. `docsPdfPath` is built by creating a **fresh** pdf-lib document and copying in the images-temp pages + every non-embedded uploaded PDF's pages (`appendDocsToPdfLibDoc`).
3. `mergedPdfPath` is built by copying `formPdfPath` to disk, loading it as a pdf-lib document, and running the same `appendDocsToPdfLibDoc` append against it.
4. The temporary images PDF is deleted once both passes are done.

If there are no non-embedded uploads at all, both passes are skipped and `mergedPdfPath` is just a copy of `formPdfPath`; `docsPdfPath` stays `null`.

Page layout uses a custom `checkPageBreak(requiredSpace)` helper that adds a page (with header/footer images redrawn) whenever the next block wouldn't fit above `MAX_Y` (page height minus footer margin) — every section calls it with an estimate of the vertical space it's about to use before drawing.

## `googleService.js` — Sheet Integration

- Auth: `google.auth.GoogleAuth` with `credentials` parsed from `GOOGLE_SERVICE_ACCOUNT_JSON`, scope `spreadsheets`.
- Target: `sheets.spreadsheets.values.append` against `SHEET_ID`, range `"Recency and Conversion Form!A1"` (the tab name in the live sheet — the code comment still says "Conversion" but the actual `range` string points at `"Recency and Conversion Form"`).
- `appendConversionRow(row)` takes the flat array built by `queueService.js`'s `buildSheetRow()` and appends it as one new row, `valueInputOption: "USER_ENTERED"`.

### Column Map (A → CH, after this change)

| Col | Source |
|---|---|
| A | submission timestamp (`Asia/Kolkata`) |
| B | `formData.fullName` |
| C | `formData.age` |
| D | `formData.gender` |
| E | `formData.mobile` |
| F | `formData.email` |
| G | `passportPhoto` attached? |
| H | `formData.contractingState` |
| I | `formData.licenseValidity` |
| J | `formData.licenseEndorsement` |
| K | `foreignLicense` attached? |
| L | SE hours `H:MM` |
| M | ME hours `H:MM` (or `"N/A"` unless `licenseEndorsement === "SE ME IR"`) |
| N | `formData.totalHours` |
| O | `formData.aircraftTypes` |
| P | `formData.lastFlightDate` |
| Q | `formData.last6MonthsAvailable` |
| R | sortie row count |
| S | total Day PIC (formatted) |
| T | total Night PIC (formatted) |
| U | total Night LDG |
| V | total Night TO |
| W | total IF (formatted) |
| X | `formData.irCheckGiven` |
| Y | `formData.irCheckAircraft` |
| Z | `formData.irCheckDate` |
| AA | `formData.irCheckValidity` |
| AB | `ca40IR` attached? |
| AC | `formData.signalReception` |
| AD | `formData.signalReceptionDate` |
| AE | `formData.signalReceptionValidity` |
| AF | `signalReceptionTest` attached? |
| AG | `formData.commercialCheckride` |
| AH | `formData.c172CheckrideDate` |
| AI | `c172CheckrideStatement` attached? |
| AJ | `formData.c172PICOption` |
| AK | `c172FlightReview` attached? |
| AL | total PIC experience `H:MM` |
| AM | `pic100Statement` attached? |
| AN | `crossCountry300Statement` attached? |
| AO | total PIC cross-country `H:MM` |
| AP | `picCrossCountryStatement` attached? |
| AQ | `formData.totalInstrumentTime` |
| AR | instrument actual `H:MM` |
| AS | instrument simulator `H:MM` |
| AT | `instrumentTimeStatement` attached? |
| AU | `formData.medicalValidity` |
| AV | `medicalAssessment` attached? |
| AW | DGCA exams summary string |
| AX–AZ | Air Navigation: result date, validity, `dgcaExam_airNavigation` attached? |
| BA–BC | Meteorology: result date, validity, attached? |
| BD–BF | Air Regulations: result date, validity, attached? |
| BG–BI | Technical General: result date, validity, attached? |
| BJ–BM | Technical Specific: result date, validity, aircraft, attached? |
| BN–BP | Composite Paper: result date, validity, attached? |
| BQ | `rtrCertificate` attached? |
| BR | `formData.rtrValidity` |
| BS | `frtolCertificate` attached? |
| BT | `formData.policeVerificationDate` |
| BU | `policeVerification` attached? |
| BV | `marksheet10` attached? |
| BW | `marksheet12` attached? |
| BX | `formData.hasSPL` |
| BY | `formData.splIssueDate` |
| BZ | `formData.splValidity` |
| CA | `splDocument` attached? |
| CB | `formData.nameChangeProcessed` |
| CC | `nameChangeCertificate` attached? |
| CD | `studentSignature` attached? |
| CE | `finalSignature` attached? |
| CF | `formData.hearAboutUs` |
| **CG** | **`formData.nationality`** *(new — header must be added manually)* |
| **CH** | **`formData.additionalRemarks`** *(new — header must be added manually)* |

## `driveService.js` — Apps Script Bridge

- Reads the finished PDF off disk, base64-encodes it, and POSTs `{ fileName, fileBase64, studentName, month }` to `process.env.APPS_SCRIPT_URL`, `timeout: 60000` (60s).
- `App Scripts Code.js` (repo root) is the receiving `doPost` handler: it files the PDF under `<DRIVE_FOLDER_ID>/<month>/<studentName>/` in Google Drive, creating the month and student subfolders if they don't exist, and returns `{ success, fileId }`.
- As noted above, a failure here (network error, bad response, non-`success` payload) is caught inside `queueService.js`'s `processJob` and only logged — it never fails or retries the job.

## `emailService.js`

- Single exported function, `sendAdminEmail({ formData, pdfPath, uploadedFiles })` (despite the name, it sends **both** the admin and the student email).
- Uses a singleton Brevo `TransactionalEmailsApi` client (`createBrevoClient`), verified once per process via `verifyConnection()` (calls `AccountApi.getAccount()`).
- **Attachments** are built with `buildAttachment(filePath, fileName)`, which skips (with a log, not a throw) any file that's missing or over the hardcoded 20 MB Brevo attachment cap:
  - Admin gets up to 2 attachments: the form-only PDF (always, if present) and the docs-only PDF (only if uploads existed).
  - Student gets 1 attachment: the merged PDF.
- **Sending**: both emails are dispatched with `Promise.all`, each individually wrapped in `sendWithRetry` — up to 3 attempts, backoff `attempt * 3000` ms. If either ultimately fails after all retries, the whole function throws (which surfaces back to `queueService.js` as a job failure/retry).
- Subjects: admin — `New Conversion & Recency Application – <fullName>`; student — `Conversion & Recency Application Received – SkyPro Aviation`. Both bodies are inline HTML strings built from `formData` (not covered field-by-field here since neither `nationality` nor `additionalRemarks` were added to the email body — this task only wires them into the PDF and Sheet, per spec).

## Environment Variables

| Variable | Read by | Purpose |
|---|---|---|
| `PORT` | `server.js` | HTTP port (default `5000`) |
| `BREVO_API_KEY` | `emailService.js` | Brevo Transactional Email API auth |
| `MAIL_FROM` | `emailService.js` | From-address for both emails |
| `ADMIN_EMAIL` | `emailService.js` | Recipient of the admin notification email |
| `RECAPTCHA_SECRET_KEY` | `server.js` | Present but unused — see Known Issues |
| `SHEET_ID` | `googleService.js` | Target spreadsheet ID |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | `googleService.js` | Full service-account credentials JSON (single-line) |
| `DRIVE_FOLDER_ID` | `App Scripts Code.js` (hardcoded there, not read from this repo's `.env` — see Security Notes in root README) | Root Drive folder for archived PDFs |
| `APPS_SCRIPT_URL` | `driveService.js` | Target URL for the Drive-upload Apps Script web app |
| `MAX_FILE_SIZE_MB`, `ALLOWED_ORIGINS`, `NODE_ENV` | present in `.env`, not read anywhere in the current `server.js`/service code | reserved / unused |

## Known Issues

- **`getRequiredFiles()` has a dead branch.** It checks `formData.c172PICOption === "flightReview"`, but the frontend radio's actual value is the literal string `"Flight Review / Check Ride on C172 in last 24 months"` (see `Frontend/frontend.md`). The two never match, so this server-side condition never fires and `c172FlightReview` is never enforced as required by the backend — only the frontend's own (correctly-matching) check in `handleSubmit` blocks that case.
- **`job.status = "completed"` is never observable via `/api/queue-status`.** In `processQueue()`, `job.status = "completed"` and `jobQueue.shift()` execute back-to-back with no `await` between them, so the completed job is removed from `jobQueue` in the same synchronous tick it's marked completed — no HTTP request can ever poll and see `"completed"`. (The frontend's poll loop relies on this by treating a job's *absence* from the list as success — see the matching known issue in `Frontend/frontend.md`.)
- **Generated PDFs leak on permanent job failure.** `queueService.js`'s failure-cleanup path only deletes `job.data.uploadedFiles`; the `formPdfPath`/`docsPdfPath`/`mergedPdfPath` produced during the failed attempt(s) are never referenced or deleted, and accumulate in `Backend/uploads/`.
- **`pdfGenerator.js` hardcodes its upload directory** as `path.join(__dirname, "../uploads")` rather than reading it from an environment variable, duplicating the same hardcoded path already used in `server.js`.
- **No Multer error handler is registered.** If a file exceeds the 2 MB `limits.fileSize`, Multer's default behavior (an unhandled `LIMIT_FILE_SIZE` error) terminates the request without ever reaching the route handler's JSON error responses — the client sees a raw connection failure/500 with no structured error body, not the friendly `400` message a normal validation failure would produce.
