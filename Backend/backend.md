# Backend — SkyPro Recency Form V2

Express API that accepts the Conversion & Recency form submission, generates PDFs, emails them, archives them to Drive, and logs a row to Google Sheets — all in a background job queue so the HTTP request returns immediately.

## Stack & Service Responsibilities

| Module | Responsibility |
|---|---|
| `server.js` | Express app, CORS, Multer upload config, reCAPTCHA verification, the three submission routes, `/api/queue-status`, `/api/job-status/:jobId`, `/health`, the orphan-upload sweep, and the Multer error handler |
| `services/queueService.js` | In-memory FIFO job queue with retry/backoff; the terminal job registry; orchestrates PDF → email → Drive → Sheets per job; builds the Google Sheet row |
| `services/pdfGenerator.js` | Renders the form-data PDF with PDFKit, then uses pdf-lib to append uploaded documents/images into a docs-only PDF and a merged PDF; reports documents it could not attach |
| `services/emailService.js` | Sends the admin and student emails via the Brevo Transactional Email API, bounded per attachment **and** per email by total base64 size, splitting across several emails when needed |
| `services/googleService.js` | Appends a row to the Google Sheet via the Sheets API v4 (service-account auth) |
| `services/driveService.js` | Uploads a finished PDF to Google Drive by POSTing base64 content to an external Google Apps Script web app (`App Scripts Code.js` at the repo root) |

## Upload Directory

`server.js` resolves its upload directory once, at boot:

```js
const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
```

In production this is intended to point at a **mounted Render persistent disk**, so uploaded files
survive a deploy and land on the same filesystem as the generated PDFs. The directory is created on
boot if missing.

`UPLOAD_DIR` is **not** set in the checked-out `Backend/.env`, so a local run falls back to
`Backend/uploads/` — the boot log prints the resolved path, which is the quickest way to confirm
which one is in use:

```
📁 Upload dir: D:\...\Backend\uploads
```

Whether the Render service actually has the disk mounted and the variable set has not been verified
from this repo (PLAN.md §4.1 is the intent).

`pdfGenerator.js` resolves the same variable (`process.env.UPLOAD_DIR || path.join(__dirname, "../uploads")`) so both halves write to one place.

### Orphan sweep

Uploaded files are only referenced by id, so a student who selects files and never submits would
otherwise leave them on disk forever. `sweepOrphanUploads()` deletes anything in `uploadDir`
older than **6 hours** (`ORPHAN_MAX_AGE_MS`). It runs **once at startup and then hourly**
(`setInterval(..., 60 * 60 * 1000)`).

Six hours is comfortably longer than any observed form session or job processing time, so the
sweep cannot catch an in-flight submission. It is also longer than the 30-minute job registry TTL
but shorter than the frontend's 8-hour localStorage window — see Known Issues.

## Submission Model

There are two submission paths. The **per-file path is the one the frontend uses**; the multipart
path is retained as a rollback target and is unchanged.

```
CURRENT (per-file):
  each file, as it is selected  ──►  POST /api/upload-file      ──► { fileId, mimetype, originalname }
  submit                        ──►  POST /api/submit-conversion-final  (JSON, no file bytes)
                                                                 ──► { jobId }
  then                          ──►  GET  /api/job-status/:jobId (poll to a terminal state)

ROLLBACK (multipart, still live):
  submit everything at once     ──►  POST /api/submit-conversion (multipart/form-data)
                                                                 ──► { jobId }
```

Both routes converge on the identical `addJob({ formData, uploadedFiles, uploadDir })` call, so
the queue, PDF pipeline, email and Sheet code are shared and unaware of which path was used.

## API Reference

### `POST /api/upload-file`

Accepts **one** file and returns an identifier for it. Called in the background the moment a
student picks a file, so no file bytes travel with the final submit.

- **Request**: `multipart/form-data`, single field named `file`.
- **Response `200`**:
  ```json
  {
    "success": true,
    "fileId": "1787238489855-ccb146c8-foreign-license-test.pdf",
    "mimetype": "application/pdf",
    "originalname": "foreign-license-test.pdf",
    "size": 614526
  }
  ```
  `fileId` is the on-disk filename, not a path — the server rejoins it with `uploadDir` later.
- **Response `400`**: `{ "error": "No file received." }`, or `{ "error": "File exceeds the 2MB size limit." }` from the Multer error handler.

This route applies **no file-type restriction** — type enforcement is client-side (`handleFile`)
plus the mimetype guard on the final submit. See Known Issues.

### `POST /api/submit-conversion-final`

JSON body; every file is already on disk from `/api/upload-file`.

- **Request**:
  ```json
  {
    "formData": { "fullName": "...", "nationality": "...", "additionalRemarks": "...", "sortieRows": [], "dgcaExamDetails": [], "dgcaExams": {} },
    "files": {
      "passportPhoto": { "fileId": "...", "mimetype": "image/jpeg", "originalname": "..." },
      "foreignLicense": { "fileId": "...", "mimetype": "application/pdf", "originalname": "..." }
    },
    "recaptchaToken": "..."
  }
  ```
  `dgcaExams` / `sortieRows` / `dgcaExamDetails` are accepted as native JSON (preferred) or as
  JSON strings (defensive, mirroring the multipart route).
- **Response `200`**: `{ "success": true, "message": "...", "jobId": "job-<timestamp>-<rand>", "info": "..." }`
- **Response `400`** — several distinct causes:
  - `{ "error": "reCAPTCHA verification required. Please complete the captcha." }` (no token)
  - `{ "error": "reCAPTCHA verification failed. Please try again." }` (Google rejected it)
  - `{ "error": "formData is required." }` / `{ "error": "Full name is required." }`
  - `{ "error": "Missing file type for <field>. Please re-select this document.", "expiredFields": ["<field>"] }` — the **mimetype guard**, below
  - `{ "error": "Missing required files: <list>" }`
- **Response `410`**: `{ "error": "Some uploaded files are no longer available. Please re-select them.", "expiredFields": ["ca40IR", "marksheet10"] }`
- **Response `500`**: `{ "error": "<exception message>" }`

#### File reconstruction, `expiredFields`, and the mimetype guard

For each entry in `files`, the route rebuilds a Multer-shaped object
(`{ fieldname, path, mimetype, originalname, size }`) so `pdfGenerator` and `queueService` need
zero changes. Three things can go wrong, and each is reported by **field name** so the student
re-selects only what actually broke — never the whole form:

1. **No `fileId`** → the field is added to `expiredFields`.
2. **File not on disk** (`fs.existsSync` fails — swept, or lost with an ephemeral filesystem) → added to `expiredFields`.
3. **Missing `mimetype`** → **immediate `400`** carrying `expiredFields: [fieldName]`.

The third is a hard failure rather than a guess on purpose. `pdfGenerator` partitions attachments
*purely* on mimetype; a missing one silently empties both `imageFiles` and `pdfFiles`, so the
merged PDF would contain the form with **no documents attached** and the job would still report
success. The type is deliberately **not** inferred from the file extension — that would be a
quieter way of guessing at the same risk.

Cases 1 and 2 are collected across all fields and returned together as a single `410` after the
loop, so a student re-selecting several expired files is told about all of them at once.

### `POST /api/submit-conversion` (rollback path)

The original multipart route. **Retained and unmodified** so the frontend can be pointed back at
it without a backend change or data migration (see PLAN.md §8). Request is
`multipart/form-data` with files attached under the field names in the Multer `fields` array;
responses match `/api/submit-conversion-final`'s `200` / `400` / `500` shapes, minus the
`expiredFields` cases, which cannot occur when the bytes arrive with the request.

### `GET /api/job-status/:jobId`

The single source of truth for whether a submission succeeded.

- **Response `200`**: `{ "status": "<state>" }`, plus `"error"` when the state is `failed`.

Resolution order: **live `jobQueue` → `finishedJobs` registry → `"unknown"`**.

| State | Meaning |
|---|---|
| `queued` | In the queue, not yet started (internally `pending`, renamed on the way out) |
| `processing` | Currently being worked on |
| `retrying` | An attempt failed; waiting out the backoff before another |
| `completed` | Every step finished — **the only success signal** |
| `failed` | Permanently failed after 3 attempts; `error` carries the message |
| `unknown` | Not in the queue and not in the registry — expired from the registry, or the process restarted |

`unknown` is **not** success. The frontend treats it, and an exhausted poll window, as an error.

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

Used only to show a **queue position** while a job is `queued`. It is no longer used to decide
success — a job's absence from this array means nothing on its own.

### `GET /health`

`{ "status": "OK", "timestamp": "<ISO string>" }`.

### `GET /`

Plain-text liveness string, no JSON.

## reCAPTCHA

**Enabled.** `verifyRecaptcha(token)` POSTs to `https://www.google.com/recaptcha/api/siteverify`
with `RECAPTCHA_SECRET_KEY` and returns `res.data.success === true`; it returns `false` on a
missing token or any network error. Both submission routes require a token and reject with `400`
before any other validation.

On boot the server logs which mode it is in:

```
🔐 reCAPTCHA: ENABLED         // RECAPTCHA_SECRET_KEY is set
🔐 reCAPTCHA: DISABLED ⚠️      // it is not
```

The old always-`true` stub is still present in `server.js` but commented out.

## Multer Configuration

Two independent instances, sharing `uploadDir` and the same 2 MB ceiling:

| | `upload` (multipart route) | `uploadSingleFile` (`/api/upload-file`) |
|---|---|---|
| Filename | `${Date.now()}-${safeName}` | `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeName}` |
| Shape | `.fields([...])`, one entry per upload field, `maxCount: 1` | `.single("file")` |
| Limit | `fileSize: 2 * 1024 * 1024` | same |

`safeName` strips everything except `[a-zA-Z0-9._-]` from the original filename.

The random suffix exists because per-file uploads are **independent, concurrent requests** rather
than one multipart submission — two students hitting the same millisecond with the same filename
would otherwise collide (PLAN.md §2.16).

Multer performs **no dimension checks**; the 413×531 / 300×150 pixel rules are client-side only.

### Multer error handler

Registered after all routes:

```js
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") return res.status(400).json({ error: "File exceeds the 2MB size limit." });
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  ...
});
```

Without it a `LIMIT_FILE_SIZE` rejection destroys the connection with no JSON body, and the
browser reports an indistinguishable "Network error".

`server.keepAliveTimeout = 120000` is set after `listen()` to avoid proxy-vs-Node keep-alive races
on Render.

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
| otherwise, `c172PICOption === "Flight Review / Check Ride on C172 in last 24 months"` | `c172FlightReview` |
| `hasSPL === "Yes"` | `splDocument` |
| `nameChangeProcessed === "Yes"` | `nameChangeCertificate` |
| for every entry in `dgcaExamDetails[]` | `dgcaExam_<exam>` |

The `c172PICOption` comparison uses the radio's **full literal label**, matching the frontend.
It previously compared against the short key `"flightReview"`, which never matched, leaving the
requirement enforced client-side only.

This list is diffed against the uploaded field names; anything missing produces a `400`.

## `queueService.js` — Queue Mechanics

- **Storage**: plain in-memory array `jobQueue`, no external broker — state is lost on process restart.
- **`MAX_QUEUE_SIZE = 50`** — `addJob` throws synchronously when full, surfacing as the `500` path.
- **Processing**: a single `processQueue()` loop guarded by `isProcessing`, triggered via `setImmediate` the first time a job arrives while idle.
- **Retry**: up to **3 attempts**. On failure `wait = Math.min(attempts * 5000, 30000)` ms, the job moves to the back of the queue, and **the whole processor blocks on `await delay(wait)`** - no other job progresses during a backoff window. An error flagged `err.nonRetryable` (a deterministic Brevo 4xx) skips the remaining attempts entirely.
- **Step idempotency**: `jobData.steps` (`driveMergedDone`, `driveDocsDone`, `adminEmailDone`, `studentEmailDone`, `sheetDone`) records each completed step and survives between attempts, so a Sheet failure on attempt 1 never re-sends an email or re-uploads to Drive on attempt 2. A step is marked done **only on success**, so a step that failed is still retried. `jobData.outcomes` and `jobData.emailStatus` accumulate the same way, so a Drive URL or a `Sent in 2 parts` status earned on attempt 1 still reaches the row written on attempt 2.

### Terminal job registry

```js
const finishedJobs = new Map();               // jobId → { status, error, finishedAt }
const FINISHED_JOB_TTL_MS = 30 * 60 * 1000;   // 30 minutes
const FINISHED_JOB_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
```

`recordFinishedJob(jobId, status, error)` is called **immediately before `jobQueue.shift()`** on
both the success and the permanent-failure branch, so a job's terminal state stays observable
after it leaves the array.

This exists because `job.status = "completed"` and `jobQueue.shift()` run back-to-back in the same
synchronous tick — no HTTP request could ever observe `"completed"` in `jobQueue`, so the old
frontend inferred success from the job's *absence*, which is exactly what a **failed** job also
looks like (PLAN.md §2.1/§2.2).

A sweep every 5 minutes drops entries older than 30 minutes, so the map cannot grow unbounded.
After that window a job resolves as `unknown`, which the frontend treats as an error.

### `processJob` step order

| # | Step | Critical? |
|---|---|---|
| 1 | Generate the PDFs | **Yes** — throws |
| 2 | Upload to Google Drive | No — but the **first durable copy** |
| 3 | Send the emails | **No** — cannot fail the job |
| 4 | Append the Sheet row | **Yes** — throws, and carries every outcome |
| 5 | Cleanup | only after full success |

> **This order is the fix for the 4 Nov 2026 incident.** Email used to be step 2 *and* critical, so
> a Brevo 400 rejected the job before Drive or the Sheet had ever run — the least important
> consumer of the data gated both durable sinks — and the permanent-failure handler then deleted
> the student's uploads. Drive now runs first and email cannot throw; its outcome is recorded in
> Sheet column CK instead of failing the job.

Steps 2 and 3 are idempotent across retries (see **Step idempotency** above), so the Sheet being
the only remaining critical step after the PDFs cannot cause a duplicate email or Drive upload.

Email is deliberately placed *after* Drive rather than after the Sheet: the Sheet is a single
`append` with no row-update path, so one write has to carry the email outcome. Nothing between
step 3 and step 4 can throw, which is what makes the row unconditional. The residual risk is a
process kill between them — the row is lost, but Drive still holds the PDFs.

### Cleanup semantics

`jobData.generatedPdfPaths = { formPdfPath, docsPdfPath, mergedPdfPath }` is hoisted onto the job
object as soon as the PDFs exist, so it outlives the local scope of `processJob`.

`generatedPdfPaths` is a **flat array** (the doc parts vary in number), holding the form-only,
docs-only and merged PDFs plus every `Docs-Part-N.pdf`.

- **Success**: every generated PDF *and* every uploaded temp file are deleted.
- **Permanent failure**: `generatedPdfPaths` is always deleted. The student's **uploaded files are
  kept unless `jobData.persisted` is true** (Drive or the Sheet accepted the application).
  Deleting them unconditionally is what turned a Brevo 400 into a lost application on
  4 Nov 2026 - the resubmit two minutes later got HTTP 410 for all 20 fields because every
  `fileId` had just been unlinked. The hourly 6-hour orphan sweep in `server.js` reclaims them
  instead, so this cannot leak disk.
- **Before a retry**: `processJob` deletes the *previous* attempt's PDFs first. Each attempt
  generates a fresh set (a new `Date.now()` in the filename), so without this only the last
  attempt's PDFs would ever be known to the failure handler and every earlier attempt would leak.

### Non-fatal outcomes recorded on the Sheet

Three things can go wrong without failing the job. Each is written to its own Sheet column so it
stops being visible only in the logs:

| Outcome | Sheet column | Source |
|---|---|---|
| `driveStatus` | CI | Drive upload result — folder URL, `OK`, or `Failed: <reason>` |
| `skippedFiles` | CJ | `pdfResult.skippedFiles` — documents that could not be merged into the PDF |
| `emailAttachmentStatus` | CK | The whole **email outcome** - `OK`, `Admin: Sent in 2 parts`, `Admin: FAILED: 400 {...}`, `Skipped: <file> (<size>)`, joined by a pipe |

## `pdfGenerator.js` — PDF Pipeline

Three output files per submission, all under `uploadDir`:

| Path | Contents | Goes to |
|---|---|---|
| `formPdfPath` (`*-Form-Only.pdf`) | The rendered form data only (PDFKit) | Admin email, attachment 1 |
| `docsPdfPath` (`*-Docs-Only.pdf`) | Uploaded images + PDFs only, no form data (pdf-lib) — only if there are extra uploads | Admin email, attachment 2 |
| `mergedPdfPath` (`*-Conversion.pdf`) | Form PDF + all uploaded images/PDFs appended | Student email; also the PDF sent to Drive |

**`EMBED_FIELDS = ["passportPhoto", "studentSignature", "finalSignature"]`** — drawn directly into
the form PDF's own photo/signature boxes and excluded from the "extra documents" set so they
aren't duplicated as appended pages.

**Two-pass pdf-lib merge**, after the PDFKit form-only PDF finalizes:

1. `buildImagesTempPdf()` renders all non-embedded image uploads into one temporary A4 PDF, so images and PDFs merge through the same pdf-lib path.
2. `docsPdfPath` — a **fresh** pdf-lib document receives the images-temp pages plus every non-embedded uploaded PDF's pages (`appendDocsToPdfLibDoc`).
3. `mergedPdfPath` — `formPdfPath` is copied, loaded as a pdf-lib document, and the same append runs against it.
4. The temporary images PDF is deleted once both passes are done.

With no non-embedded uploads, both passes are skipped: `mergedPdfPath` is a copy of `formPdfPath`
and `docsPdfPath` stays `null`.

### `skippedFiles`

`generatePDF` returns `skippedFiles` — an array of **fieldnames** that could not be added to the
merge. A field is recorded when:

- the file is missing from disk at merge time,
- `imgDoc.openImage()` throws (corrupt or unreadable image),
- the uploaded PDF fails to load or its pages fail to copy.

`generatePDF` **does not throw** for these — a submission with one unreadable document still
produces a PDF and completes. `queueService` logs the list loudly and writes it to Sheet column
**CJ**, so a document silently missing from the merged PDF is visible on the row instead of only
in the logs.

Page layout uses `checkPageBreak(requiredSpace)`, which adds a page (redrawing header/footer)
whenever the next block wouldn't fit above `MAX_Y`.

## `emailService.js`

- Single exported function
  `sendAdminEmail({ formData, pdfPath, uploadedFiles, driveFolderUrl, sendAdmin, sendStudent })`
  - despite the name it sends **both** the admin and the student email.
- Singleton Brevo `TransactionalEmailsApi` client, verified once per process via `verifyConnection()`.
- **Sending**: admin **first**, then student, each caught independently. **This function never
  throws.** It returns per-recipient outcomes and the job continues regardless. It used to be one
  `Promise.all` whose rejection failed the whole job - see PLAN.md 2.14.
- **Subjects**: admin - `New Conversion & Recency Application - <fullName>`; student -
  `Conversion & Recency Application Received - SkyPro Aviation`. A multi-part set appends
  `(Part n of m)`.
- **Returns**
  `{ adminStatus, studentStatus, adminParts, studentParts, adminSent, studentSent, adminSkipped, studentSkipped, skippedAttachments, brevoAttempts, brevoSent, errors }`.
- `sendAdmin` / `sendStudent` are the idempotency switches: `queueService` passes `false` for a
  recipient a previous attempt already delivered, and the outcome reports it via `*Skipped`.
- `brevoAttempts` / `brevoSent` make per-job quota usage visible in the logs rather than inferred.

### Attachment size guard

Brevo's transactional ceiling is **20MB per email including the HTML body**, and attachments
travel as inline base64 (**+33%**). Two independent bounds are enforced:

```js
const PER_EMAIL_ENCODED_BUDGET = 19 * 1024 * 1024;   // sum of base64 bytes per email
const BODY_MARGIN_BYTES        = 256 * 1024;         // reserve for htmlContent
const ATTACHMENT_MAX_RAW =                           // per attachment
  Number(process.env.BREVO_ATTACHMENT_MAX_RAW) || 3.5 * 1024 * 1024;
const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024;        // hard backstop only
const encodedSize = (n) => Math.ceil(n / 3) * 4;     // exact base64 length
```

> **The bug this replaced.** The old guard compared each file's **raw** size against 20MB - the
> wrong unit (the `.toString("base64")` was on the very next line) and the wrong scope (per file,
> not per email). A 16.01MB docs PDF passed it and reached Brevo as ~21.3MB, so HTTP 400. No
> total was computed anywhere. See PLAN.md 9.1.

`packIntoEmails(attachments)` is the total guard: a greedy bin-pack into groups where
`sum(ceil(raw/3)*4) + BODY_MARGIN_BYTES <= PER_EMAIL_ENCODED_BUDGET`. Input order is preserved,
so the form PDF leads the first email. Nothing is dropped for being collectively too large - it
goes in the next email.

`ATTACHMENT_MAX_RAW` is 3.5MB because Brevo's own docs say each attachment "should be less than
4MB"; whether that is advisory or enforced is undocumented, so 3.5MB is safe either way.
`pdfGenerator` reads the **same** env var to bound the doc parts it emits.

`buildAttachment(filePath, fileName)` returns `null` rather than throwing when a file is missing,
and `{ name, content, raw }` otherwise - `raw` is what the packer measures.

**Attachment assignment**

| Recipient | Attachments |
|---|---|
| Admin | form-only PDF + every `docsParts` entry (or the single docs-only PDF from a pre-parts caller) |
| Student | the merged PDF when it fits one email; otherwise the same form + parts split |

`email.attachment` is assigned **only when the group is non-empty** - Brevo rejects an empty
array, which was a latent 400 whenever every attachment was missing.

**The recipient is told.** `oversizeNotice(skipped)` injects a red banner into whichever email
lost an attachment, and `partNotice(part, total, group)` heads every email of a multi-part set
with what it contains and what else is coming. Both link the Drive folder when `driveFolderUrl`
is available. The same list reaches Sheet column **CK**.

### Retry classification

`err.response.data` - Brevo's actual explanation - is logged on **every** failure, alongside
`err.response.status`. The SDK is axios-based, so `err.message` is only the generic
`Request failed with status code 400`; discarding the body is why the 4 Nov 2026 incident could
not be diagnosed from the logs.

| Status | Behaviour |
|---|---|
| no response (network) | retry, backoff `attempt * 3000` ms |
| `429` | retry, honouring `Retry-After` (capped at 60s) |
| `5xx` | retry |
| any other `4xx` | **`nonRetryable`, thrown on the first attempt** |

Retrying a deterministic 400 produced **nine** identical doomed calls per email (3 email attempts
x 3 job attempts). `queueService` also honours `err.nonRetryable` to skip the remaining job
attempts.

## `driveService.js` — Apps Script Bridge

- Reads the finished PDF, base64-encodes it, and POSTs `{ fileName, fileBase64, studentName, month }` to `APPS_SCRIPT_URL` with a 60s timeout. `studentName` is sanitised to `[a-zA-Z0-9-]`; `month` is `YYYY-MM`.
- Throws on `{ success: false }`, carrying the Apps Script's own error message.
- **Returns the entire response payload** — `{ success, fileId, folderId, folderUrl }` — not just `fileId`, so the caller can record a link to the containing folder rather than to one file.

`App Scripts Code.js` (repo root) files the PDF under `<DRIVE_FOLDER_ID>/<month>/<studentName>/`,
creating the month and student subfolders if absent, and returns:

```json
{ "success": true, "fileId": "...", "folderId": "...", "folderUrl": "https://drive.google.com/drive/folders/<folderId>" }
```

### The Drive Upload column (CI)

`processJob` captures the result of the **first** `uploadToDrive` call (the merged Conversion PDF).
Both uploads target the same student folder, so one URL covers both PDFs.

| Outcome | Column CI |
|---|---|
| Success | the folder URL |
| Success, but the Apps Script has not been redeployed | `OK` |
| Second upload failed after the first succeeded | `<folder URL> (Documents.pdf upload failed: <reason>)` |
| First upload failed | `Failed: <reason>` |

`driveResult` is declared **outside** the `try` precisely so the partial case keeps the folder link
instead of discarding it.

Drive upload remains **non-critical** — every failure is caught inside `processJob` and logged; it
never fails or retries the job.

> ⚠️ `folderId`/`folderUrl` only appear once the Apps Script is **redeployed as a new version**.
> Editing the script does nothing to the live web app URL. Until then the response carries only
> `{ success, fileId }`, `folderUrl` is `undefined`, and the column falls back to `OK`. See Known Issues.

## `googleService.js` — Sheet Integration

- Auth: `google.auth.GoogleAuth` with credentials parsed from `GOOGLE_SERVICE_ACCOUNT_JSON`, scope `spreadsheets`.
- Target: `sheets.spreadsheets.values.append` against `SHEET_ID`, range `"Recency and Conversion Form!A1"`, `valueInputOption: "USER_ENTERED"`.
- `appendConversionRow(row)` appends the flat array from `buildSheetRow()` as one new row.

### Column Map — A → CK (89 columns)

`buildSheetRow()` returns a **positional** array. Every entry carries its column letter as a
comment in the source, and all 89 labels have been checked against their true positions.

> **Append only.** Inserting a value anywhere above CK shifts every later column and corrupts the
> sheet against its header row and all historical rows.

| Col | Source |
|---|---|
| A | submission timestamp (`Asia/Kolkata`) |
| B | `fullName` |
| C | `age` |
| D | `gender` |
| **E** | **`nationality`** |
| F | `mobile` |
| G | `email` |
| H | `passportPhoto` attached? |
| I | `contractingState` |
| J | `licenseValidity` |
| K | `licenseEndorsement` |
| L | `foreignLicense` attached? |
| M | SE hours `H:MM` |
| N | ME hours `H:MM`, or `"N/A"` unless `licenseEndorsement === "SE ME IR"` |
| O | `totalHours` |
| P | `aircraftTypes` |
| Q | `lastFlightDate` |
| R | `last6MonthsAvailable` |
| S | sortie row count |
| T | total Day PIC (`Hh Mm`) |
| U | total Night PIC |
| V | total Night LDG |
| W | total Night TO |
| X | total IF |
| Y | `irCheckGiven` |
| Z | `irCheckAircraft` |
| AA | `irCheckDate` |
| AB | `irCheckValidity` |
| AC | `ca40IR` attached? |
| AD | `signalReception` |
| AE | `signalReceptionDate` |
| AF | `signalReceptionValidity` |
| AG | `signalReceptionTest` attached? |
| AH | `commercialCheckride` |
| AI | `c172CheckrideDate` |
| AJ | `c172CheckrideStatement` attached? |
| AK | `c172PICOption` |
| AL | `c172FlightReview` attached? |
| AM | total PIC experience `H:MM` |
| AN | `pic100Statement` attached? |
| AO | `crossCountry300Statement` attached? |
| AP | total PIC cross-country `H:MM` |
| AQ | `picCrossCountryStatement` attached? |
| AR | `totalInstrumentTime` |
| AS | instrument actual `H:MM` |
| AT | instrument simulator `H:MM` |
| AU | `instrumentTimeStatement` attached? |
| AV | `medicalValidity` |
| AW | `medicalAssessment` attached? |
| AX | DGCA exams summary string |
| AY–BA | Air Navigation: result date, validity, attached? |
| BB–BD | Meteorology: result date, validity, attached? |
| BE–BG | Air Regulations: result date, validity, attached? |
| BH–BJ | Technical General: result date, validity, attached? |
| BK–BN | Technical Specific: result date, validity, **aircraft**, attached? |
| BO–BQ | Composite Paper: result date, validity, attached? |
| BR | `rtrCertificate` attached? |
| BS | `rtrValidity` |
| BT | `frtolCertificate` attached? |
| BU | `policeVerificationDate` |
| BV | `policeVerification` attached? |
| BW | `marksheet10` attached? |
| BX | `marksheet12` attached? |
| BY | `hasSPL` |
| BZ | `splIssueDate` |
| CA | `splValidity` |
| CB | `splDocument` attached? |
| CC | `nameChangeProcessed` |
| CD | `nameChangeCertificate` attached? |
| CE | `studentSignature` attached? |
| CF | `finalSignature` attached? |
| CG | `hearAboutUs` |
| **CH** | **`additionalRemarks`** |
| CI | **Drive Upload** — folder URL / `OK` / `Failed: <reason>` |
| CJ | **Documents Skipped** — `skippedFiles`, comma-joined |
| CK | **Email Attachments** - `emailAttachmentStatus` (now the full email outcome, not just drops) |

"attached?" columns render `Attached` / `Not Attached`.

The DGCA summary in AX formats each checked exam as
`<label>: <resultDate> – <status>`, where status is `❌ EXPIRED`, `⚠️ SPL EXAM REQUIRED`, or
`✅ Valid until <date>`; the string is `None` when no exams are checked.

Sortie totals (T–X) **exclude** rows marked `OUT OF RECENCY`, matching the frontend's summary.

## Environment Variables

| Variable | Read by | Purpose |
|---|---|---|
| `PORT` | `server.js` | HTTP port (default `5000`) |
| `UPLOAD_DIR` | `server.js`, `pdfGenerator.js` | Upload/PDF working directory. Set to the mounted Render persistent disk in production; falls back to `Backend/uploads/` |
| `BREVO_API_KEY` | `emailService.js` | Brevo Transactional Email API auth |
| `MAIL_FROM` | `emailService.js` | From-address for both emails |
| `ADMIN_EMAIL` | `emailService.js` | Recipient of the admin notification email |
| `RECAPTCHA_SECRET_KEY` | `server.js` | reCAPTCHA v2 server-side verification — **in use**; its absence downgrades the boot log to `DISABLED ⚠️` |
| `SHEET_ID` | `googleService.js` | Target spreadsheet ID |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | `googleService.js` | Full service-account credentials JSON (single line) |
| `DRIVE_FOLDER_ID` | `App Scripts Code.js` (hardcoded there, not read from this `.env`) | Root Drive folder for archived PDFs |
| `APPS_SCRIPT_URL` | `driveService.js` | Target URL of the deployed Drive-upload Apps Script web app |
| `MAX_FILE_SIZE_MB`, `ALLOWED_ORIGINS`, `NODE_ENV` | present in `.env`, not read anywhere | reserved / unused — the 2 MB cap is hardcoded and CORS is wide open (`cors()` with no options) |

## Known Issues

- **The Apps Script must be redeployed as a NEW VERSION before `folderUrl` appears.** Editing the
  script in the editor does nothing to the live web app URL. Verified against the live
  `APPS_SCRIPT_URL`: it still answers with `{ success: true, fileId }` and no `folderId`/`folderUrl`,
  so Sheet column CI currently records `OK` rather than a link. Fix: Apps Script editor →
  **Deploy → Manage deployments →** edit the active deployment → **Version: New version → Deploy**,
  keeping the same deployment so `APPS_SCRIPT_URL` stays valid.
- **`buildImagesTempPdf()` leaves a blank page when an image fails.** It calls
  `imgDoc.addPage({ size: "A4", margin: 0 })` *before* `imgDoc.openImage(file.path)`. If
  `openImage` throws, the `catch` records the field in `skippedFiles` — but the page it already
  added stays in the document. The result is a blank A4 page in the merged PDF for every image
  that fails to decode. Moving `openImage` above `addPage` would fix it.
- **`/api/upload-file` accepts any file type.** It has no mimetype or extension filter, so the
  only type enforcement is the client-side check in `handleFile` and the presence-only mimetype
  guard on the final submit. A crafted request can put arbitrary content in `uploadDir`; it is
  never executed or served back, but it is stored.
- **Retry backoff blocks the whole queue.** `await delay(wait)` sits in the shared `processQueue`
  loop, so one job's 5–30s backoff stalls every other queued job (PLAN.md §2.10).
- **`MAX_QUEUE_SIZE = 50`** is a hard ceiling — a 100-student batch would be rejected with a `500`
  once the queue filled (PLAN.md §2.9).
- **Queue state is lost on restart.** `jobQueue` and `finishedJobs` are in-memory only. A deploy or
  crash mid-processing loses queued jobs; their `jobId` then resolves as `unknown`, which the
  frontend correctly reports as "could not confirm" rather than success.
- **The orphan sweep window is shorter than the frontend's persistence window.** Files are deleted
  after 6 hours, but localStorage keeps `uploadedFiles` for 8 hours. A student who leaves the form
  open for 6–8 hours returns to fields showing "✓ Uploaded" whose bytes are gone. This is handled
  rather than silent — the submit returns `410` naming exactly those fields — but the two windows
  disagree by design and could be reconciled.
- **CORS is wide open.** `app.use(cors())` with no options; `ALLOWED_ORIGINS` is present in `.env`
  but unread.
- **No rate limiting** on any endpoint, including `/api/upload-file`.
