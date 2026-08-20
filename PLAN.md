# PLAN.md — Skypro Recency Form V2: Upload Reliability & Truthful Submission

**Service:** `srv-d604grali9vc73an9igg` · Node · Render **Starter (512MB)**
**Frontend:** `recency.skyproaviation.org` (Vite build, Hostinger)
**Backend:** `https://skypro-recency-form-backend.onrender.com`
**Repo:** `pulkitdigital/Skypro-Recency-Form-Backend`

> **Status of this document.** Every item in §2 was verified by reading `server.js`, `form.jsx`,
> `queueService.js`, `pdfGenerator.js`, `driveService.js`, `package.json` and the root README.
> Items that could **not** be verified from source are isolated in §9 and must not be treated
> as facts. The form is live in production — nothing here ships without the §7 test pass.

> **Implementation status.** Phase 1 (§4) and Phase 2 (§5) are **implemented in the codebase**.
> Each §2 finding below is tagged ✅ SHIPPED or ⬜ OPEN against the current source. "Shipped" means
> the code is written and reads correctly — it does **not** mean the §7 test pass has been run.
> §7 and §9 record what has and has not actually been exercised, and both remain the honest
> account. One shipped item is additionally **blocked on a deploy step outside this repo** — see
> §5.5.

---

## 1. Two Independent Problems

These are separate failures with separate fixes. Do not conflate them.

| | **Problem A — Network error** | **Problem B — False success** |
|---|---|---|
| Where | Before the request reaches Express | After the job is queued |
| Symptom | "Network error. Please check your internet connection." | "Application processed successfully!" with no PDF, no email, no Sheet row |
| Who sees it | The student, immediately | Nobody — it is silent |
| Severity | Visible, recoverable (retry) | **Invisible, unrecoverable — the application is lost** |
| Fix | §4 — per-file background upload | §5 — terminal job status |

Problem B is the more serious of the two. It is not a hypothesis; the mechanism is traced in §2.1.

---

## 2. Verified Findings

### 2.1 🔴 Failed jobs are reported to the student as success — CONFIRMED · ✅ SHIPPED (§5.1–5.3)

`queueService.js`, permanent-failure branch:

```js
job.status = "failed";
job.error = err.message;
cleanupFiles(...);
jobQueue.shift();          // job leaves the array immediately
```

`getQueueStatus()` maps over `jobQueue` only. Once shifted, the job is unobservable.

`form.jsx` poll loop:

```js
const currentJob = statusResponse.data.jobs?.find((j) => j.id === jobId);
if (!currentJob) { jobCompleted = true; break; }   // absence treated as success
```

→ `setStatus("✅ Application processed successfully!")` + Thank You popup.

**A job that failed all 3 attempts produces the same client-side outcome as a job that succeeded.**

### 2.2 🔴 `"completed"` is unobservable — CONFIRMED · ✅ SHIPPED (§5.1)

Success branch of `processQueue`:

```js
job.status = "completed";
console.log(`✅ Completed ${job.id}`);
jobQueue.shift();
```

All three statements are synchronous with no `await` between them. No HTTP request can observe
`status === "completed"`; the job is gone within the same tick.

**Consequence:** `form.jsx`'s `if (currentJob.status === "completed")` branch is dead code. **All**
success detection — genuine and false alike — flows through the `!currentJob` path in §2.1.

> ⚠️ **This invalidates earlier advice to simply delete the `!currentJob` branch.** Deleting it
> without first adding a terminal-status source would make *every* submission report failure.
> §5 must land before or with that change.

### 2.3 🔴 A reconstructed file object without `mimetype` silently drops all documents · ✅ SHIPPED (§4.3)

`pdfGenerator.js` partitions attachments purely on `mimetype`:

```js
const imageFiles = uploadedFiles.filter((f) => f.mimetype && f.mimetype.startsWith("image/") && ...);
const pdfFiles   = uploadedFiles.filter((f) => f.mimetype === "application/pdf" && ...);
const hasExtras  = imageFiles.length > 0 || pdfFiles.length > 0;
```

Under multipart, multer supplies `mimetype`. Under the new JSON endpoint (§4.3) the objects are
rebuilt by hand — omit `mimetype` and both arrays are empty, `hasExtras` is `false`, and the
`else` branch runs: merged PDF = form only, `docsPdfPath` = `null`.

No error is thrown. The job reports success. The defect surfaces only when someone opens the
Drive folder.

**Requirement:** `mimetype` must be carried end-to-end — upload response → frontend state →
localStorage → submit payload → reconstructed object. This is the single highest-risk item in
Phase 1.

### 2.4 🟠 Generated PDFs leak on failure · ✅ SHIPPED (§5.6)

`processJob` creates `formPdfPath`, `docsPdfPath`, `mergedPdfPath` in local scope. Cleanup runs only
at the end, after every step succeeds. On `throw`, those paths are lost with the stack frame.

`queueService`'s permanent-failure handler cleans only `job.data.uploadedFiles` — not the generated
PDFs. Each retry regenerates with a fresh `Date.now()` timestamp.

3 attempts × 3 PDFs ≈ **9 orphaned files per permanently-failed job.**

Matches the README note that `Backend/uploads/` holds leftovers from prior runs.

### 2.5 🟠 `pdfGenerator.js` hardcodes its own upload directory · ✅ SHIPPED (§4.1)

```js
const uploadDir = path.join(__dirname, "../uploads");   // ignores process.env
```

Once a persistent disk is mounted (§3.1), uploads land in `/var/data/uploads` while generated PDFs
are written to `Backend/uploads` — on the ephemeral filesystem. Both must read the same env var, or
the disk buys nothing for generated output.

### 2.6 🟠 Error-branch ordering makes every timeout read as a connectivity failure · ✅ SHIPPED (§4.10)

```js
} else if (err.request) {                    // axios timeouts also set err.request
  errorMessage = "Network error. Please check your internet connection.";
} else if (err.code === "ECONNABORTED") {    // unreachable
```

`ECONNABORTED` must be tested first. Until then the logs cannot distinguish a timeout from a
genuine connectivity failure — which is why the original diagnosis took as long as it did.

### 2.7 🟠 Poll window is shorter than real processing time · ✅ SHIPPED (§5.4)

`maxPollAttempts = 60` → ~60s, plus ~6s of hardcoded `await delay(2000)` steps that display
fabricated progress ("Generating your documents…") unconnected to backend state.

Normal processing is ~30–45s; a heavy submission exceeds 60s. When the window expires the loop
exits and falls straight through to the success message.

**Any submission slower than ~60s is currently shown a false success.**

### 2.8 🟡 Backend never enforces the `c172FlightReview` requirement · ✅ SHIPPED (§5.8)

```js
} else if (formData.c172PICOption === "flightReview") {     // getRequiredFiles()
```

`form.jsx` submits the literal string `"Flight Review / Check Ride on C172 in last 24 months"`.
The comparison is never true. Server-side enforcement is currently supplied only by the frontend.

### 2.9 🟡 `MAX_QUEUE_SIZE = 50` · ⬜ OPEN (§6)

Job 51 makes `addJob` throw → HTTP 500. Fine at present volume; a hard ceiling under a 100-student
batch.

### 2.10 🟡 Retry backoff blocks the whole queue · ⬜ OPEN (§6)

```js
await delay(wait);   // inside the processQueue while-loop
```

Up to 30s per retry during which no other job progresses.

### 2.11 🟡 Drive failure is swallowed with no visible trace · ✅ SHIPPED (§5.5)

```js
} catch (driveErr) {
  console.warn("⚠️  Drive upload failed (non-critical):", driveErr.message);
}
```

The job completes, the student is emailed, the Sheet row is written — and no PDF exists in Drive.
Recorded nowhere except ephemeral logs.

Treating Drive as non-critical is the **right** call (the PDF still reaches admin and student by
email). The gap is visibility, not severity.

### 2.12 🟡 Base64 Drive upload is memory-heavy · ⬜ OPEN (§9.2)

```js
const fileBuffer = fs.readFileSync(filePath);        // e.g. 9.5MB Buffer
const fileBase64 = fileBuffer.toString("base64");    // ~12.7MB string
await axios.post(scriptUrl, { fileBase64, ... });    // serialised again by axios
```

Two PDFs per job → roughly 50MB transient across buffer + base64 + serialised body.

Consistent with the observed memory baseline stepping 110MB → 250MB and not returning: V8 grows its
heap and does not release it to the OS. This is **high-water retention, not necessarily a leak** —
see §9.2.

### 2.13 ✅ Puppeteer is NOT in the production path — CORRECTION

Per the README, Puppeteer is used only by `previewPdf.js`, a standalone local script. `queueService`
→ `pdfGenerator` uses PDFKit + pdf-lib exclusively.

> ⚠️ **This corrects earlier analysis that named Puppeteer as the primary memory risk.** It never
> launches in production. Moving it to `devDependencies` remains worthwhile — it pulls ~400MB of
> Chromium on every Render build — but it is a **build-time** win, not a runtime one.

### 2.14 🟡 Open endpoints, no rate limiting, reCAPTCHA disabled · ◐ PARTLY SHIPPED

**reCAPTCHA is now enforced.** `verifyRecaptcha()` calls Google's `siteverify` with
`RECAPTCHA_SECRET_KEY` and returns `res.data.success === true`; both submission routes reject with
400 before any other validation, and the frontend widget gates the submit button. The old
always-`true` stub remains in `server.js`, commented out.

**Still open:** `app.use(cors())` allows all origins, there is no rate limiter, and
`/api/upload-file` applies no file-type filter. `ALLOWED_ORIGINS` and `MAX_FILE_SIZE_MB` are still
never read. Exposure rose with §4.2 as predicted: the per-file endpoint can be scripted to fill the
disk, bounded only by the 6-hour sweep. Mitigations in §6.

### 2.15 🟡 No multer error handler · ✅ SHIPPED (§4.4)

A `LIMIT_FILE_SIZE` rejection destroys the connection with no JSON response — the browser surfaces
it as yet another "Network error."

### 2.16 🟡 Filename collision window · ✅ SHIPPED (§4.2)

```js
cb(null, `${Date.now()}-${safeName}`);
```

Two uploads of the same original filename within the same millisecond overwrite each other. Rare
today (one multipart request); more reachable once uploads are independent and concurrent.

### 2.17 🟡 localStorage expiry is 2h · ✅ SHIPPED (§4.11)

`STORAGE_EXPIRY = 2 * 60 * 60 * 1000`. A student who takes two hours loses the form on refresh.

---

## 3. Architecture

**Now**
```
[fill form ~10 min] → [Submit] → ~40 files in one request → 120s timeout → ❌
```

**Target**
```
[select file] → POST /api/upload-file ─┐
[select file] → POST /api/upload-file ─┤  during form fill, one at a time
[select file] → POST /api/upload-file ─┘
                       ↓
[Submit] → ~5KB JSON → addJob → poll /api/job-status/:jobId → completed | failed
```

Files continue to land on the Render filesystem (now persistent). PDF generation, Brevo, Sheets and
the Apps Script → Drive path are **unchanged**.

**Out of scope:** S3/R2, Postgres, lowering the 2MB PDF cap, storing raw documents on Drive,
client-side PDF compression.

---

## 4. Phase 1 — Upload Reliability

Removes Problem A. Additive only; the existing multipart route stays live as the rollback path.

### 4.1 Render Persistent Disk

Settings → Disks → Add Disk · Mount `/var/data` · **1 GB** (growable, not shrinkable).

Env: `UPLOAD_DIR=/var/data/uploads`

Read it in **both** `server.js` and `pdfGenerator.js` (§2.5).

> Attaching a disk disables zero-downtime deploys (~30–60s per deploy) and blocks multi-instance
> scaling. Do not deploy during admission hours.

### 4.2 `POST /api/upload-file`

One file in, identifier out. Response **must** include `mimetype` and `originalname` (§2.3).

Add a random suffix to the multer filename (§2.16).

### 4.3 `POST /api/submit-conversion-final`

JSON body: `{ formData, files: { <fieldName>: { fileId, mimetype, originalname } } }`

Reconstructs multer-shaped objects — `fieldname`, `path`, `mimetype`, `originalname`, `size` — so
`pdfGenerator` and `queueService` need **zero changes**.

Before enqueueing:
1. Every referenced file still exists on disk → else **HTTP 410** with `expiredFields`, so the
   student re-selects only what is missing.
2. `getRequiredFiles(formData)` satisfied → else HTTP 400.

Keep `/api/submit-conversion` mounted and untouched.

### 4.4 Multer error handler

After all routes. Converts `LIMIT_FILE_SIZE` and friends into JSON 400s (§2.15).

### 4.5 Orphan cleanup

Hourly sweep, deleting files older than **6 hours** — comfortably longer than the slowest observed
form session (§2.17 raises localStorage to 8h; cleanup can be raised to match if needed).

### 4.6 `keepAliveTimeout` / `headersTimeout`

Set to 120s / 130s to avoid proxy-vs-Node connection races.

### 4.7 Frontend — background upload

`browser-image-compression` for `passportPhoto`, `studentSignature`, `finalSignature` only —
`maxSizeMB: 0.15`, `initialQuality: 0.85`, **`maxWidthOrHeight: undefined`** so the 413×531 and
300×150 dimension contracts are preserved. PDFs are not touched; the 2MB cap stays.

On file select: validate → compress if image → upload immediately → store
`{ fileId, mimetype, originalname }` keyed by field.

All state setters use the functional form (`prev => …`). Two files selected seconds apart upload
concurrently; object-spread over a captured value would silently drop one.

### 4.8 Frontend — per-field upload status

Progress bar → ✓ Uploaded → ✕ Failed (re-select). Replaces the current green filename line.

### 4.9 Frontend — submit sends JSON only

Blocks submission while any upload is in flight or failed. Handles HTTP 410 by clearing state for
the named fields only.

### 4.10 Frontend — error ordering

`ECONNABORTED` first, then `err.response.data.error`, then `err.response`, then `err.request` (§2.6).

### 4.11 Frontend — persistence

`STORAGE_EXPIRY` 2h → 8h. Persist the uploaded-file map alongside form data so a refresh does not
force re-uploading.

---

## 5. Phase 2 — Truthful Submission

Removes Problem B. **This is the phase that matters most.**

### 5.1 Terminal job registry

`queueService` keeps a `finishedJobs` map (`jobId → { status, error, finishedAt }`), written
immediately **before** `jobQueue.shift()` in both the success and permanent-failure branches.
Entries expire after ~30 minutes.

This is what makes `completed` observable at all (§2.2).

### 5.2 `GET /api/job-status/:jobId`

Returns one of: `queued` · `processing` · `retrying` · `completed` · `failed` · `unknown`
(with `error` on `failed`).

Resolution order: live queue → finished map → `unknown`.

### 5.3 Frontend polls job status, not the queue array

| Backend state | Student sees |
|---|---|
| `completed` | ✅ Application submitted successfully |
| `failed` | ❌ Processing failed. Contact support. Ref: `{jobId}` |
| `unknown` | ❌ Could not confirm your submission. Contact support before resubmitting. |
| poll window exhausted | ❌ Could not confirm your submission. Contact support before resubmitting. |
| `queued` / `processing` / `retrying` | ⏳ Processing… (with queue position) |

**Success has exactly one source: `completed`.** Absence is an error. Timeout is an error.

Also: delete the `await delay(2000)` fabrications (§2.7) and drive the text from real state.

### 5.4 Poll window 60s → 5 minutes

Not a workaround — the current 60s window is *itself* a false-success generator (§2.7). Purely a
client-side loop counter; touches no validation or form state.

Show queue position from `queueLength`, already returned by `/api/queue-status`.

### 5.5 Sheet outcome columns · ✅ SHIPPED, ⚠️ one deploy step outstanding

The per-job `PENDING → PROCESSING → DONE` Sheet status was **not** built. What shipped instead is
three append-only outcome columns on the existing row, which covers the visibility gap in §2.11
without a second write path:

| Col | Column | Values |
|---|---|---|
| CI | Drive Upload | folder URL · `OK` · `Failed: <reason>` · `<folder URL> (Documents.pdf upload failed: …)` |
| CJ | Documents Skipped | `skippedFiles` from `pdfGenerator`, comma-joined |
| CK | Email Attachments | attachments dropped by the 20MB guard (§5.7) |

`App Scripts Code.js` and `driveService.js` now return `folderId`/`folderUrl`, so CI holds a
clickable link to the student's folder — which contains both `Conversion.pdf` and `Documents.pdf` —
rather than a single file link. `driveResult` is captured outside the `try` so a partial failure
keeps the folder link instead of discarding it. Drive remains non-critical.

> ⚠️ **Blocked on a deploy step outside this repo.** The Apps Script must be redeployed as a
> **new version** (Deploy → Manage deployments → New version) before `folderUrl` appears. Verified
> against the live `APPS_SCRIPT_URL` on 20 Aug 2026: it still answers `{ success: true, fileId }`
> with no `folderId`/`folderUrl`, so CI currently records the `OK` fallback. The backward-compatible
> fallback is deliberate — the column must never read `"undefined"`.

Jobs still do **not** survive a restart; that was the other half of the original proposal and was
not built. A job lost to a restart resolves as `unknown`, which the frontend reports as
"could not confirm" rather than success — the safe outcome, but not the same as durability.

### 5.6 Generated-PDF cleanup on failure

Hoist the three generated paths so the permanent-failure handler can delete them (§2.4).

### 5.7 Email attachment size guard · ✅ SHIPPED

`emailService.js` has now been reviewed, which resolves §9.1. The ceiling is
`MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024` (20MB, Brevo's limit), and attachments are inline base64.

`buildAttachment()` returns `null` rather than throwing when a file is missing or oversized, so an
oversized PDF no longer sinks the job. The drop is surfaced three ways: pushed onto
`skippedAttachments`, returned to `queueService` for Sheet column CK, and injected into the
affected email as a red notice banner telling the recipient which file was omitted and to contact
support for a copy.

A Drive link is **not** substituted for the attachment — the recipient is told to contact support
instead. Worth revisiting now that CI carries a real folder URL.

### 5.8 Backend `c172FlightReview` condition

Compare against the literal string the frontend sends, or normalise both to a shared constant (§2.8).

---

## 6. Phase 3 — Hardening (not required to fix A or B)

| Item | Note |
|---|---|
| ~~Re-enable reCAPTCHA~~ | ✅ **Done** — `verifyRecaptcha` now calls Google's `siteverify`; both routes reject a missing or invalid token |
| Lock CORS to `ALLOWED_ORIGINS` | Env var documented but unread |
| Rate-limit `/api/upload-file` | Per-IP, and a per-session file cap (~45). Still open |
| Restrict `/api/upload-file` by type | It currently accepts **any** mimetype; only the client checks type |
| Disk guard | Reject uploads above ~80% disk use, log an alert |
| Raise `MAX_QUEUE_SIZE` | 50 is a hard ceiling for a 100-student batch (§2.9) |
| Non-blocking retry backoff | §2.10 |
| Puppeteer → `devDependencies` | Build-time saving only — **not** a runtime fix (§2.13) |
| Rotate the service-account key | README flags `skypro.json` committed in plaintext |

---

## 7. Test Plan

Nothing ships without these passing on a staging deploy.

> **Nothing in this section has been ticked off.** The code for §4 and §5 is written, and parts of
> it have been exercised in isolation (see the note after §7.6), but the golden path has not been
> run end-to-end against real credentials. Treat every unchecked box below as genuinely unchecked.

### 7.1 Golden path
- [ ] Every file shows progress and reaches ✓ Uploaded
- [ ] Submit responds in < 3s
- [ ] **`Conversion.pdf` contains the form *plus all documents*** ← proves §2.3
- [ ] **`Documents.pdf` exists and is non-empty** ← proves §2.3
- [ ] Page count matches the old flow for the same inputs
- [ ] Admin (2 attachments) and student emails delivered
- [ ] Sheet row correct across all **89** columns (A → CK — the count grew with `nationality` at E and the three outcome columns CI/CJ/CK)
- [ ] `uploads/` empty after completion

### 7.2 Slow network (DevTools → Slow 4G)
- [ ] All uploads complete, no network error
- [ ] Submit still fast

### 7.3 Concurrency — 3 devices, simultaneous
- [ ] All 3 succeed
- [ ] 3 Drive folders, 3 Sheet rows, no cross-contamination (§2.16)
- [ ] Memory stays under 512MB

### 7.4 Failure paths — the critical set
- [ ] Break Brevo credentials → job fails 3× → **student sees ❌, never ✅** ← proves §2.1
- [ ] Same run → generated PDFs removed from `uploads/` ← proves §2.4
- [ ] Restart mid-processing → student sees "could not confirm", **not** success
- [ ] File > 2MB → clear message, not "Network error" ← proves §2.15
- [ ] Delete an uploaded file from disk, then submit → HTTP 410 naming only that field
- [ ] Break the Apps Script URL → job still completes, Sheet records Drive = Failed ← §2.11
- [ ] Drive succeeds → Sheet column CI holds a **folder URL that opens both PDFs** ← §5.5 (needs the Apps Script redeploy first)
- [ ] Corrupt an uploaded image → job completes, Sheet column CJ names the dropped field ← `skippedFiles`

### 7.5 Long session
- [ ] Upload, wait 2h, submit → succeeds
- [ ] Upload, wait **7h**, submit → the 6h sweep has removed the files; expect a clean 410 naming them, not a false success (localStorage holds 8h — the two windows disagree by design)
- [ ] Deploy mid-session with disk attached → files survive
- [ ] Refresh mid-form → uploaded files still ✓

### 7.6 Heavy submission
- [ ] ~40 documents at 2MB each → completes without poll-window expiry
- [ ] Measure and record actual wall-clock processing time ← feeds §9.3

### 7.7 Form UX (Part A)
- [x] Submit blocked on a missing document scrolls to **that field**, not to an unrelated red element — the old class scan landed 2722px away from the failing `marksheet12`
- [x] While `loading`, every control is uneditable — measured 91/91 `:disabled`, including file pickers and the sortie Add/Delete buttons
- [x] Uploading a file does not move the page — 134 scroll samples across a 600KB upload, all identical
- [ ] Force a terminal failure → fields editable again with data intact *(the code path is `finally { setLoading(false) }`, but reaching it in a browser needs a completed reCAPTCHA — not exercised)*

**What has actually been exercised so far**, outside a full golden-path run:

- `POST /api/upload-file` end-to-end from the real form — file on disk, correct `fileId`/`mimetype`.
- The Drive leg against the live Apps Script: two PDFs uploaded, both landing in one student folder,
  confirmed via Drive metadata (shared `parentId`). This is what established that the deployed
  script still returns no `folderUrl`.
- The Part A items ticked above.

Everything else — Sheet write, email delivery, the queue's terminal states under a real job — is
untested. See §9.

---

## 8. Rollback

Phase 1 is purely additive; `/api/submit-conversion` remains live and unmodified.

Deploy order: **backend first** (new endpoints inert until the frontend switches) → verify with
curl → **frontend second**.

To revert: point the frontend at the old endpoint and redeploy. No backend change, no data
migration.

Phase 2 modifies `queueService` and `form.jsx` — tag the release before deploying.

---

## 9. Explicitly Unverified

These are **not** established. Do not build on them without measuring first.

**9.0 The Sheet-write and email-delivery legs have never been run against real credentials.**
This is the largest gap and it has not closed. `googleService.appendConversionRow()` and
`emailService.sendAdminEmail()` have been **read**, not **executed**. Specifically, none of the
following has been observed happening:

- a row actually landing in the live Sheet, or its 89 values landing under the right headers;
- the header row containing the columns this plan assumes (E `nationality`, CG `hearAboutUs`,
  CH `additionalRemarks`, CI/CJ/CK outcomes) — the sheet is written **positionally**, so a header
  row that disagrees corrupts silently rather than erroring;
- an admin or student email arriving, with or without attachments;
- the 20MB guard firing on a real oversized PDF;
- a job reaching `completed` through the real queue.

The column map in `Backend/backend.md` is derived from the source array and its positions were
checked programmatically — it is an accurate description of **what the code writes**, which is not
the same as a claim about **what the live sheet expects**. §7.1 is what closes this.

**9.1 Brevo attachment ceiling.** ✅ **Resolved.** `emailService.js` has now been read: the cap is
`MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024` and attachments are inline base64. Oversized files are
skipped, not thrown on, and the recipient gets a notice banner. §5.7 is implemented on that basis.
Not yet exercised against a real oversized PDF — see §9.0.

**9.2 Whether the memory baseline is bounded.** One graph cannot distinguish a genuine leak from
normal V8 high-water retention. Monitor across 2–3 days before drawing a conclusion.

**9.3 Processing time for very large submissions.** The two-pass merge in `pdfGenerator` copies
every attachment page twice (once for `docsOnlyDoc`, once for `mergedDoc`), and `driveService`
base64-encodes each output. Both scale with page count, but no timing has been measured. §7.6
produces the first real number.

**9.4 Apps Script payload ceiling.** Current volumes work — the Drive folders are proof, and a
two-PDF upload was re-confirmed working on 20 Aug 2026. The behaviour of a substantially larger PDF
is still untested. Failures are no longer *silently* swallowed — they land in Sheet column CI — but
they still do not fail the job (§2.11, §5.5).

**9.5 Whether the deployed Apps Script matches `App Scripts Code.js`.** The file in this repo
returns `folderId`/`folderUrl`; the deployed web app, measured on 20 Aug 2026, does not. The repo
file is the intended source of truth, but nothing enforces that the live deployment matches it —
there is no version check, and a stale deployment degrades silently to the `OK` fallback rather
than erroring. After redeploying, confirm CI holds a real URL before assuming they are in sync.

---

## 10. Open Actions

| # | Action | Owner |
|---|---|---|
| 1 | Reconcile Sheet rows against actual submissions for the last 5 days; contact any student whose application was lost to §2.1 | Pulkit |
| 2 | ~~Send `emailService.js` for review~~ ✅ Done — reviewed, §9.1 resolved, §5.7 implemented | — |
| 2b | **Redeploy the Apps Script as a new version** so Sheet column CI holds a folder URL instead of `OK` (§5.5) | Pulkit |
| 3 | Confirm Drive uses a Shared Drive — service accounts have no personal quota | — |
| 4 | Google One renewal — due 19 Aug 2026 | Client |
| 5 | Decide whether Drive upload stays non-critical (recommended: yes, with the Sheet column from §5.5) | Pulkit |

---

## 11. Rejected

| Rejected | Reason |
|---|---|
| Raise the submit timeout | Treats the symptom. Per-file upload removes the wait entirely |
| PDF cap 2MB → 1MB | Forces manual compression on ~6 documents per student; background upload already removes the constraint |
| Client-side PDF compression | Only rasterisation yields real savings, and these are DGCA submission documents — unreadable scans are a worse outcome than large files |
| S3 / Cloudflare R2 | Persistent disk plus the existing Drive path covers current volume |
| Postgres | Sheet + Status column suffices below ~200 submissions/day |
| Raw documents to Drive | Triples storage; server disk is correct for 6-hour temp files |
| Remove Puppeteer for runtime gain | Not in the production path (§2.13) — build-time saving only |
