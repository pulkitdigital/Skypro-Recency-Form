# Frontend — SkyPro Recency Form V2

Single-page React form for the Conversion & Recency Admission application. Everything lives in one route — no router is used.

## Stack

| Piece | Library | Notes |
|---|---|---|
| UI framework | React 19 | Function components + hooks only |
| Build tool | Vite 7 | `npm run dev` / `npm run build` / `npm run preview` |
| Styling | Tailwind CSS 4 via `@tailwindcss/vite` | Utility classes inline in JSX, no CSS modules |
| HTTP | Axios | Per-file uploads, one JSON submit, then a polling GET — see [Submission flow](#submission-flow) |
| Image compression | `browser-image-compression` | Applied to the three image fields before upload |
| Bot protection | `react-google-recaptcha` | **Active.** The widget renders above the submit button and the token gates both the button and the backend |
| Icons | `react-icons` | Used in `Footer.jsx` / `HeroSection.jsx` |
| Lint | ESLint 9 flat config | `npm run lint` |

## Component Tree

```
main.jsx
└── App.jsx
    ├── HeroSection.jsx
    ├── form.jsx  (ConversionRecencyForm — the entire form)
    │   ├── FormHeader.jsx        (title + "Important Instructions" banner)
    │   └── ThankYouPopup.jsx     (post-submit modal)
    └── Footer.jsx
```

All form state lives in `form.jsx`; the other components are presentational (`FormHeader` and `Footer` render static content, `ThankYouPopup` takes only `isOpen`/`onClose`).

## Field Reference — `form.jsx`

State key → section → input type → required → validation. "Required (always)" means the JSX `required` attribute is unconditional; "Conditional" states the exact condition under which the field is rendered/required.

| State key | Section | Input type | Required | Validation |
|---|---|---|---|---|
| `fullName` | 1. Personal Details | text | Always | none beyond `required` |
| `age` | 1 | number | Always | `/^\d{1,2}$/`; `onBlur` clears the value and alerts if `< 18` |
| `gender` | 1 | radio (Male / Female) | Always | — |
| `nationality` | 1 | radio (Indian National / Foreign National) | Always | — |
| `mobile` | 1 | tel | Always | `pattern="[0-9]{10}"`, `maxLength=10`, non-digits stripped on input |
| `email` | 1 | email | Always | native email validation |
| `passportPhoto` | 1 | file (JPG/JPEG) | Always | exactly 413×531 px, ≤2MB |
| `contractingState` | 2. License Details | text | Always | — |
| `licenseValidity` | 2 | date, or literal `"Lifetime"` | Always | date input unless the "Lifetime" checkbox is ticked, which sets `"Lifetime"` and disables the date input |
| `licenseEndorsement` | 2 | radio (SE / SE IR / SE ME IR) | Always | — |
| `foreignLicense` | 2 | file (PDF) | Always | ≤2MB |
| `totalSEHours` / `totalSEMinutes` | 3. Total Flying Hours | number | Always | minutes `/^\d{1,2}$/` and ≤59 |
| `totalMEHours` / `totalMEMinutes` | 3 | number | Conditional — `licenseEndorsement === "SE ME IR"` | same minutes rule |
| `totalHours` | 3 | text (disabled) | — | auto-calculated |
| `aircraftTypes` | 3 | text | Always | — |
| `lastFlightDate` | 3 | date | Always | — |
| `last6MonthsAvailable` | 4. Last 6 Months | radio (Yes/No) | Always | — |
| `sortieRows[]` (aircraft, category, typeOfFlight, ldg, to, hours, minutes, dateFlown) | 4 | dynamic table | Rendered only when `last6MonthsAvailable === "Yes"`; every visible cell is `required` except `ldg`/`to` (disabled unless `typeOfFlight === "Night PIC"`) | `ldg`/`to` ≤2 digits, `hours` 1–2 digits, `minutes` 1–2 digits ≤59; `validity` computed and disabled |
| `irCheckGiven` | 4 | radio (Yes/No) | Conditional — `last6MonthsAvailable === "Yes"` | — |
| `irCheckAircraft` | 4 | text | Conditional — `irCheckGiven === "Yes"` | — |
| `irCheckDate` | 4 | date | Conditional — `irCheckGiven === "Yes"` | — |
| `irCheckValidity` | 4 | text (disabled) | — | auto-calculated |
| `ca40IR` | 4 | file (PDF) | Conditional — `irCheckGiven === "Yes"` | ≤2MB |
| `signalReception` | 4 | radio (Yes/No) | Conditional — `irCheckGiven === "Yes"` | — |
| `signalReceptionDate` | 4 | date | Conditional — `signalReception === "Yes"` | — |
| `signalReceptionValidity` | 4 | text (disabled) | — | auto-calculated |
| `signalReceptionTest` | 4 | file (PDF) | Conditional — `signalReception === "Yes"` | ≤2MB |
| `commercialCheckride` | 5. Commercial Checkride | radio (C172 / Other Than C172) | Always | — |
| `c172CheckrideDate` | 5 | date | Conditional — `commercialCheckride === "C172"` | — |
| `c172CheckrideStatement` | 5 | file (PDF) | Conditional — `commercialCheckride === "C172"` | ≤2MB |
| `c172PICOption` | 5 | radio, 3 literal-string options | Conditional — `commercialCheckride === "Other Than C172"` | one of `"10 hrs PIC on C172 in the last 24 Months"`, `"Flight Review / Check Ride on C172 in last 24 months"`, `"Neither 10 hrs PIC nor Flight Review on C172"` |
| `c172FlightReview` | 5 | file (PDF) | Conditional — `c172PICOption === "Flight Review / Check Ride on C172 in last 24 months"` | ≤2MB |
| `totalPICExperienceHours` / `Minutes` | 6. PIC Experience | number | Always | minutes ≤59 |
| `pic100Statement` | 6 | file (PDF) | Always | ≤2MB |
| `crossCountry300Statement` | 6 | file (PDF) | Always | ≤2MB |
| `totalPICCrossCountryHours` / `Minutes` | 6 | number | Always | minutes ≤59 |
| `picCrossCountryStatement` | 6 | file (PDF) | Always | ≤2MB |
| `instrumentActualHours` / `Minutes` | 6 | number | Always | minutes ≤59 |
| `instrumentSimulatorHours` / `Minutes` | 6 | number | Always | minutes ≤59 |
| `totalInstrumentTime` | 6 | text (disabled) | — | auto-calculated |
| `instrumentTimeStatement` | 6 | file (PDF) | Always | ≤2MB |
| `medicalValidity` | 7. Medical & DGCA Exams | date | Always | — |
| `medicalAssessment` | 7 | file (PDF) | Always | ≤2MB |
| `dgcaExams.<key>` (6 checkboxes) | 7 | checkbox | Optional | checking one pushes a matching entry into `dgcaExamDetails`; unchecking removes it |
| `dgcaExamDetails[].aircraft` | 7 | text | Conditional — only the `technicalSpecific` entry | — |
| `dgcaExamDetails[].resultDate` | 7 | date | Required per checked exam | drives the validity calculation |
| `dgcaExamDetails[].validity` | 7 | text (disabled) | — | auto-calculated |
| `dgcaExam_<key>` | 7 | file (PDF) | Required per checked exam | ≤2MB |
| `rtrCertificate` | 8. Additional Documents | file (PDF) | Always | ≤2MB |
| `rtrValidity` | 8 | text | Always | — |
| `frtolCertificate` | 8 | file (PDF) | Always | ≤2MB |
| `policeVerificationDate` | 8 | date | Always | — |
| `policeVerification` | 8 | file (PDF) | Always | ≤2MB |
| `marksheet10` | 8 | file (PDF) | Always | ≤2MB |
| `marksheet12` | 8 | file (PDF) | Always | ≤2MB |
| `hasSPL` | 8 | radio (Yes/No) | Always | — |
| `splIssueDate` | 8 | date | Conditional — `hasSPL === "Yes"` | — |
| `splValidity` | 8 | date | Conditional — `hasSPL === "Yes"` | — |
| `splDocument` | 8 | file (PDF) | Conditional — `hasSPL === "Yes"` | ≤2MB |
| `nameChangeProcessed` | 8 | radio (Yes/No) | Always | — |
| `nameChangeCertificate` | 8 | file (PDF) | Conditional — `nameChangeProcessed === "Yes"` | ≤2MB |
| `disclaimerAccepted` (own `useState`) | 9. Self Declaration | checkbox | Always | `required`; also gates the submit button |
| `studentSignature` | 9 | file (JPG/JPEG) | Always | exactly 300×150 px, ≤2MB |
| `hearAboutUs` | 10. How Did You Hear About Us | text | Optional | no `required` attribute |
| `additionalRemarks` | 11. Additional Remarks | textarea | Optional | `maxLength=2000`, live counter below the field |
| `declarationAccepted` (own `useState`) | 12. Final Declaration (heading renders as "Declaration") | checkbox | Always | `required`; also gates the submit button |
| `finalSignature` | 12 | file (JPG/JPEG) | Always | exactly 300×150 px, ≤2MB |

### The two newer fields

Both are ordinary keys in the `form` object, so they serialise into `formData` with no special handling anywhere in the chain.

- **`nationality`** — radio in Section 1 (Indian National / Foreign National). In the generated PDF it is the fourth row of the **`1. PERSONAL DETAILS`** table, between Gender and Mobile Number. Sheet column **E**.
- **`additionalRemarks`** — free-text `<textarea>` in Section 11, `maxLength=2000` with a live counter. In the PDF it gets its own **`10. ADDITIONAL REMARKS`** section, rendered **only when non-empty**, with the text word-wrapped to the content width and a `checkPageBreak` sized from `heightOfString` so a long remark moves to a fresh page instead of overflowing. Sheet column **CH**.

Neither appears in the admin or student email body — they reach the PDF and the Sheet only.

## Conditional-Rendering Map

- `last6MonthsAvailable === "Yes"` → sortie table + the "IR Check Given?" radio.
- `irCheckGiven === "Yes"` → `irCheckAircraft`, `irCheckDate`, `irCheckValidity`, `ca40IR`, and the "Signal Reception Test Given?" radio.
- `signalReception === "Yes"` → `signalReceptionDate`, `signalReceptionValidity`, `signalReceptionTest`.
- `commercialCheckride === "C172"` → `c172CheckrideDate` + `c172CheckrideStatement`; `"Other Than C172"` → the 3-way `c172PICOption` radio instead.
- `c172PICOption === "Flight Review / Check Ride on C172 in last 24 months"` → `c172FlightReview`.
- `hasSPL === "Yes"` → `splIssueDate`, `splValidity`, `splDocument`.
- `nameChangeProcessed === "Yes"` → `nameChangeCertificate`.
- `licenseEndorsement === "SE ME IR"` → the ME Hours/Minutes pair in Section 3.

## File Upload Rules

- **Passport photo** (`passportPhoto`): JPG/JPEG only, exactly **413 × 531 px**.
- **Signatures** (`studentSignature`, `finalSignature`): JPG/JPEG only, exactly **300 × 150 px**.
- **Every other upload field**: PDF only (`application/pdf`).
- **Every field**: max **2 MB**, checked in `handleFile` in the order **size → type → dimensions**.
- Dimension checks load the file into an `Image()` client-side; there is no server-side re-check.

## Per-File Background Upload

Files are **not** held until submit. `handleFile` validates, stores the `File` in `files`, and then
calls `uploadFileInBackground(fieldName, file)` **without awaiting** it, so the student can keep
filling the form or pick the next document while the current one uploads.

Three state maps track it, all updated with the **functional** `setState` form because two
overlapping uploads must not clobber each other:

| State | Shape |
|---|---|
| `uploadedFiles` | `fieldName → { fileId, mimetype, originalname }` — the server-side identity |
| `uploadStatus` | `fieldName → "uploading" \| "uploaded" \| "failed"` |
| `uploadProgress` | `fieldName → 0-100`, driven by axios `onUploadProgress` |

**Compression**: the three fields in `IMAGE_COMPRESS_FIELDS`
(`passportPhoto`, `studentSignature`, `finalSignature`) are run through `imageCompression` first
with `maxSizeMB: 0.15` and `initialQuality: 0.85`. `maxWidthOrHeight` is deliberately left
`undefined` so compression never alters the 413×531 / 300×150 dimensions the backend expects.
A compression failure is caught and the original file is uploaded instead.

The upload POSTs `multipart/form-data` to `/api/upload-file` and stores the returned
`{ fileId, mimetype, originalname }`. On any error the field is marked `"failed"` and the student
is asked to re-select it.

`renderUploadStatus(fieldName)` renders the per-field feedback: a progress bar and
"Uploading… N%", then "✓ Uploaded: &lt;name&gt;", or "✕ Upload failed — please re-select the file".

## Auto-Calculation Logic

All run in `useEffect` hooks keyed on their source fields and write back into `form`.

- **`totalHours`** — SE + ME converted to decimal hours, summed, converted back to `H:MM`.
- **`totalInstrumentTime`** — actual + simulator, same decimal round-trip.
- **`age`** — calendar age from `dob`, minus 1 if the birthday hasn't occurred yet this year.
- **`irCheckValidity`** — `irCheckDate + 6 months − 1 day`; before today → `"OUT OF RECENCY"`.
- **`signalReceptionValidity`** — identical rule applied to `signalReceptionDate`.
- **Sortie row `validity`** (in `handleSortieChange`) — identical rule applied to `dateFlown`. Rows flagged `"OUT OF RECENCY"` are excluded from the Section 4 summary totals.
- **DGCA exam `validity`** (in `handleExamDetailChange`) — from `resultDate`:
  - `validityDate = resultDate + 2 years + 6 months − 1 day`
  - `expiryDate = resultDate + 5 years − 1 day`
  - `expiryDate < today` → `"Expired"`
  - `validityDate < today ≤ expiryDate` → `"SPL Exam Required"`
  - otherwise → the formatted `validityDate`

## localStorage

- **Key**: `conversionFormData`
- **Expiry**: **8 hours** (`STORAGE_EXPIRY = 8 * 60 * 60 * 1000`), read on mount and removed if stale.
- **Debounce**: written 500ms after the last change to any watched state.
- **Persisted**: `form` (every field, `nationality` and `additionalRemarks` included automatically — they are just more keys), `sortieRows`, `dgcaExamDetails`, `disclaimerAccepted`, `declarationAccepted`, `uploadedFiles`, plus a `timestamp`.
- **Not persisted**: `files` (real `File` objects are not JSON-serialisable), `fileErrors`, `uploadStatus`, `uploadProgress`, `recaptchaToken`.
- **Cleared**: only on confirmed success.

**Why `uploadedFiles` is the authority.** Because `File` objects cannot survive a reload, `files`
is always empty after a refresh — but `uploadedFiles` holds `{ fileId, mimetype, originalname }`,
which is plain serialisable data and *does* survive. On mount those entries are restored and every
restored field is marked `"uploaded"`, so the student does not re-upload documents already sitting
on the server.

Everything downstream therefore consults `uploadedFiles`, never `files`:

- each file input is `required={!uploadedFiles[field]}`,
- the missing-documents check is `requiredFiles.filter((f) => !uploadedFiles[f])`,
- the submit payload sends `files: uploadedFiles`.

Checking both maps would block submission entirely after any refresh.

> The 8-hour window is longer than the backend's 6-hour orphan sweep, so a form left open for
> 6–8 hours can show "✓ Uploaded" for bytes that have since been deleted. That case is handled,
> not silent: the submit returns `410` naming exactly those fields. See `Backend/backend.md`.

## Submission Flow

1. **Client-side gates**, in order. Each sets a status message and scrolls to the relevant place:
   1. `disclaimerAccepted` / `declarationAccepted` unchecked
   2. no `recaptchaToken`
   3. any field still `"uploading"` or `"failed"`
   4. any required document missing from `uploadedFiles`

   The `requiredFiles` array is built inline in `handleSubmit`, mirroring the backend's `getRequiredFiles()`.

2. **Payload assembly**: `form` is copied to `formWithFormattedDates` and the date fields
   (`licenseValidity` unless `"Lifetime"`, `lastFlightDate`, `irCheckDate`, `signalReceptionDate`,
   `c172CheckrideDate`, `medicalValidity`, `policeVerificationDate`, `splIssueDate`, `splValidity`)
   are reformatted `YYYY-MM-DD` → `DD/MM/YYYY`. `sortieRows` gain a `ldgTo` string, and
   `dgcaExamDetails` result dates are reformatted.

3. **POST** `${VITE_API_URL}/api/submit-conversion-final` as **JSON**, 120s timeout:
   ```js
   {
     formData: { ...formWithFormattedDates, sortieRows, dgcaExamDetails },
     files: uploadedFiles,
     recaptchaToken,
   }
   ```
   No file bytes travel with this request — they were uploaded as they were picked.

4. **Poll** `GET /api/job-status/${jobId}` once per second, up to **300 attempts (5 minutes)**.
   `completed`, `failed` and `unknown` end the loop; `queued`, `processing` and `retrying` update
   the on-screen status and keep polling. While `queued`, `/api/queue-status` is consulted purely
   to show a queue position. A failed poll request is swallowed and retried.

5. **Success is gated solely on `"completed"`.** Nothing else is treated as success — not a job's
   absence, not `unknown`, not an exhausted poll window, not a network failure while polling:

   | Outcome | Result |
   |---|---|
   | `completed` | ✅ success message, Thank You popup, full reset, `clearLocalStorage()`, scroll to top |
   | `failed` | ❌ "Processing failed. Please contact support. Ref: &lt;jobId&gt;" |
   | `unknown` or poll window exhausted | ❌ "Could not confirm your submission. Contact support before resubmitting." |

   **Form state and localStorage are only cleared on `completed`** — every error path leaves the
   student's data intact so they can retry.

6. **`expiredFields` handling**: a `400` or `410` whose body carries `expiredFields` clears
   `uploadedFiles`, `uploadStatus`, `uploadProgress` and `files` **for only those fields**, blanks
   the corresponding native inputs (otherwise the browser keeps showing a filename for a field the
   UI now reports as empty), and asks the student to re-select just those documents.

## Error Scrolling, Locking, and Status Scrolling

### Scrolling to the field that actually failed

Every file input registers itself under its own field name:

```jsx
<input type="file" name="marksheet12" ref={registerFileField("marksheet12")} … />
```

`registerFileField` writes into a `fileFieldRefs` map, and `resolveField(name)` reads back out of
it (also resolving `"disclaimer"`, `"declaration"` and `"recaptcha"` to their own refs).
`scrollToFirstField(fields)` walks the offending field names in order and scrolls to the first one
currently rendered, with `scrollIntoView({ behavior: "smooth", block: "center" })` followed by
`focus({ preventScroll: true })`. If none is rendered it falls back to the status banner, which
names them all anyway.

Each blocked path supplies its own field list — pending/failed uploads, missing documents, and the
`expiredFields` array from a `400`/`410`.

This replaced a `document.querySelector(".border-red-400, .text-red-600, .bg-red-50")` scan that
took the first DOM match. Those classes are not exclusive to errors: on a filled-in form the first
match is a static red note about the CA-35 form, and once a sortie row exists it is that row's red
delete button. Measured on a live page, a `marksheet12` failure scrolled to a point **2722px away**
from `marksheet12`.

**Native `required` fields are left to the browser**, which focuses the first invalid control by
itself. Only the custom checks the browser cannot see are handled here.

### Locking the form while submitting

The whole form body is wrapped in a single `<fieldset disabled={loading}>`, so every control
inherits `:disabled` at once — inputs, radios, checkboxes, textareas, file pickers, the sortie
table's Add/Delete row buttons, and the DGCA exam checkboxes. Verified in the browser: **91 of 91
controls** report `:disabled` while it is set. A per-input flag was rejected because every new
field would have to remember to opt in.

Layout notes: Tailwind's preflight already zeroes fieldset margin/padding/border, and `min-w-0`
cancels the UA's `min-inline-size: min-content`, which would otherwise stop the inner grids from
shrinking. Confirmed at runtime — `min-inline-size: 0`, no border/padding/margin, grids still two
columns, no horizontal overflow.

The status banner and the submit button sit **outside** the fieldset: the banner must stay at full
contrast, and the button keeps its own
`disabled={loading || !disclaimerAccepted || !declarationAccepted || !recaptchaToken}`.

Because the lock is just `loading`, the `finally { setLoading(false) }` block releases it on
**every** terminal error — failed, unknown, exhausted poll window, network failure — so the student
can retry immediately with their data intact. Only a completed submission stays locked, and that
path resets the form anyway. `opacity-60` is applied while locked as a visible cue.

### Scrolling to the status banner

The banner carries a `statusRef` and is scrolled into view on **submit-level changes only**:
submission start, terminal success, terminal failure, and validation blocks that have no field to
target.

Per-file upload progress deliberately does **not** scroll — it updates several times a second and
would yank the page while the student is typing. Confirmed on a real 600KB upload: 134 scroll
samples taken across the transfer, all identical.

Both helpers defer ~50ms, because they are called immediately after `setStatus()` and the banner
mounting at the top of the form shifts everything below it.

## Environment Variables

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | Base URL of the backend API (defaults to `http://localhost:5000`) |
| `VITE_RECAPTCHA_SITE_KEY` | reCAPTCHA v2 site key for the widget |

## Known Issues

- **Compressed images lose their original filename.** `imageCompression()` returns a value that
  reaches `FormData.append("file", …)` without a filename, so the browser labels the part `blob`.
  Verified end-to-end: selecting `my-passport-photo.jpg` renders **"✓ Uploaded: blob"** and the
  file lands on the server as `1787238895294-6270c63e-blob` — no original name, no extension.
  Only the three `IMAGE_COMPRESS_FIELDS` are affected. It is cosmetic for correctness (the
  `mimetype` travels separately in the JSON payload, so the PDF merge still partitions correctly)
  but it makes the confirmation text useless to the student and the file unidentifiable on disk.
  Fix: re-wrap the compressed result, e.g. `new File([compressed], file.name, { type: file.type })`.
- **The reCAPTCHA widget is not covered by the submit lock.** `<fieldset disabled>` has no effect
  on the cross-origin iframe the widget renders into. In practice the token is already obtained
  before `loading` is ever true, so this has no impact on the flow.
