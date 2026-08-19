# Frontend — SkyPro Recency Form V2

Single-page React form for the Conversion & Recency Admission application. Everything lives in one route — no router is used.

## Stack

| Piece | Library | Notes |
|---|---|---|
| UI framework | React 19 | Function components + hooks only, no class components |
| Build tool | Vite 7 | `npm run dev` / `npm run build` / `npm run preview` |
| Styling | Tailwind CSS 4 via `@tailwindcss/vite` | Utility classes inline in JSX, no CSS modules |
| HTTP | Axios | Single POST + polling GET, see [Submission flow](#submission-flow) |
| Bot protection | `react-google-recaptcha` | **Installed but currently fully commented out** — the import, the `RECAPTCHA_SITE_KEY` read, the `recaptchaToken` state, the `<ReCAPTCHA>` element, and the submit-blocking check are all disabled in `form.jsx`. The dependency is still in `package.json`. |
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

All form state lives in `form.jsx` (`ConversionRecencyForm`); the other components are presentational and receive no form data as props (`FormHeader` and `Footer` render static content; `ThankYouPopup` only takes `isOpen`/`onClose`).

## Field Reference — `form.jsx`

State key → section → input type → required → validation. "Required (always)" means the JSX `required` attribute is unconditional; "Required (conditional)" states the exact condition under which the field is rendered/required.

| State key | Section | Input type | Required | Validation |
|---|---|---|---|---|
| `fullName` | 1. Personal Details | text | Always | none beyond `required` |
| `age` | 1 | number | Always | must match `/^\d{1,2}$/`; `onBlur` clears the value and alerts if `< 18` |
| `gender` | 1 | radio (Male / Female) | Always | — |
| `nationality` | 1 | radio (Indian National / Foreign National) | Always | — |
| `mobile` | 1 | tel | Always | `pattern="[0-9]{10}"`, `maxLength=10`, non-digits stripped on input |
| `email` | 1 | email | Always | native email validation |
| `passportPhoto` | 1 | file (JPG/JPEG only) | Always | exactly 413×531 px, ≤2MB |
| `contractingState` | 2. License Details | text | Always | — |
| `licenseValidity` | 2 | date, or literal string `"Lifetime"` | Always | date input unless the "Lifetime" checkbox is ticked, which sets the value to `"Lifetime"` and disables the date input |
| `licenseEndorsement` | 2 | radio (SE / SE IR / SE ME IR) | Always | — |
| `foreignLicense` | 2 | file (PDF) | Always | ≤2MB |
| `totalSEHours` / `totalSEMinutes` | 3. Total Flying Hours | number | Always | minutes: `/^\d{1,2}$/` and `≤59` |
| `totalMEHours` / `totalMEMinutes` | 3 | number | Conditional — only rendered/required when `licenseEndorsement === "SE ME IR"` | same minutes rule |
| `totalHours` | 3 | text (disabled) | — | auto-calculated, not user-editable |
| `aircraftTypes` | 3 | text | Always | — |
| `lastFlightDate` | 3 | date | Always | — |
| `last6MonthsAvailable` | 4. Last 6 Months | radio (Yes/No) | Always | — |
| `sortieRows[]` (aircraft, category, typeOfFlight, ldg, to, hours, minutes, dateFlown) | 4 | dynamic table | Rendered only when `last6MonthsAvailable === "Yes"`; every visible cell in a row is `required` except `ldg`/`to` (disabled unless `typeOfFlight === "Night PIC"`, no `required` attr) | `ldg`/`to` ≤2 digits, `hours` 1–2 digits, `minutes` 1–2 digits ≤59; `validity` is computed and disabled |
| `irCheckGiven` | 4 | radio (Yes/No) | Conditional — only when `last6MonthsAvailable === "Yes"` | — |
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
| `c172PICOption` | 5 | radio, 3 literal-string options | Conditional — `commercialCheckride === "Other Than C172"` | value is one of: `"10 hrs PIC on C172 in the last 24 Months"`, `"Flight Review / Check Ride on C172 in last 24 months"`, `"Neither 10 hrs PIC nor Flight Review on C172"` |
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
| `dgcaExams.<key>` (6 checkboxes: airNavigation, meteorology, airRegulations, technicalGeneral, technicalSpecific, compositePaper) | 7 | checkbox | Optional | checking one pushes a matching entry into `dgcaExamDetails`; unchecking removes it |
| `dgcaExamDetails[].aircraft` | 7 | text | Conditional — only for the `technicalSpecific` exam entry | — |
| `dgcaExamDetails[].resultDate` | 7 | date | Required per checked exam | drives the validity calculation below |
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
| `disclaimerAccepted` (own `useState`, not in `form`) | 9. Self Declaration | checkbox | Always | blocks submit if unchecked |
| `studentSignature` | 9 | file (JPG/JPEG) | Always | exactly 300×150 px, ≤2MB |
| `hearAboutUs` | 10. How Did You Hear About Us | text | Optional | no `required` attribute |
| `additionalRemarks` | 11. Additional Remarks | textarea | Optional | `maxLength=2000`, live counter shown below the field |
| `declarationAccepted` (own `useState`) | 12. Final Declaration (heading renders as "Declaration", no visible number) | checkbox | Always | blocks submit if unchecked |
| `finalSignature` | 12 | file (JPG/JPEG) | Always | exactly 300×150 px, ≤2MB |

## Conditional-Rendering Map

- `last6MonthsAvailable === "Yes"` → reveals the sortie table + the "IR Check Given?" radio.
- `irCheckGiven === "Yes"` → reveals `irCheckAircraft`, `irCheckDate`, `irCheckValidity`, `ca40IR` upload, and the "Signal Reception Test Given?" radio.
- `signalReception === "Yes"` → reveals `signalReceptionDate`, `signalReceptionValidity`, `signalReceptionTest` upload.
- `commercialCheckride === "C172"` → reveals `c172CheckrideDate` + `c172CheckrideStatement`. `commercialCheckride === "Other Than C172"` → reveals the 3-way `c172PICOption` radio instead.
- `c172PICOption === "Flight Review / Check Ride on C172 in last 24 months"` → reveals `c172FlightReview` upload.
- `hasSPL === "Yes"` → reveals `splIssueDate`, `splValidity`, `splDocument` upload.
- `nameChangeProcessed === "Yes"` → reveals `nameChangeCertificate` upload.
- `licenseEndorsement === "SE ME IR"` → reveals the ME Hours/Minutes pair in Section 3 (SE hours are always shown).

## File Upload Rules

- **Passport photo** (`passportPhoto`): JPG/JPEG only, exactly **413 × 531 px**.
- **Signatures** (`studentSignature`, `finalSignature`): JPG/JPEG only, exactly **300 × 150 px**.
- **Every other upload field**: PDF only (`application/pdf`).
- **Every field**: max **2 MB**, enforced client-side in `handleFile` before type or dimension checks run (size → type → dimensions, in that order).
- Dimension checks load the file into an `Image()` object client-side and reject on any mismatch — there is no server-side dimension re-check (see `Backend/backend.md`).

## Auto-Calculation Logic

All of the following run in `useEffect` hooks keyed on their source fields and write back into `form` via `setForm`.

- **`totalHours`** — SE (`totalSEHours:totalSEMinutes`) + ME (`totalMEHours:totalMEMinutes`, `0` if not applicable) converted to decimal hours, summed, converted back to `H:MM`.
- **`totalInstrumentTime`** — actual (`instrumentActualHours:Minutes`) + simulator (`instrumentSimulatorHours:Minutes`), same decimal round-trip.
- **`age`** — standard calendar age from `dob`: `today.year - birth.year`, minus 1 if the birthday hasn't occurred yet this year (month earlier, or same month with an earlier day).
- **`irCheckValidity`** — `irCheckDate + 6 months − 1 day`. If that date is before today → `"OUT OF RECENCY"`; otherwise the formatted date.
- **`signalReceptionValidity`** — identical `+6 months −1 day` rule applied to `signalReceptionDate`.
- **Sortie row `validity`** (per row, in `handleSortieChange`) — identical `+6 months −1 day` rule applied to that row's `dateFlown`. Rows flagged `"OUT OF RECENCY"` are excluded from the Section 4 summary totals (Day PIC, Night PIC, Night LDG/TO, IF).
- **DGCA exam `validity`** (per exam, in `handleExamDetailChange`) — from `resultDate`:
  - `validityDate = resultDate + 2 years + 6 months − 1 day`
  - `expiryDate = resultDate + 5 years − 1 day`
  - `expiryDate < today` → `"Expired"`
  - `validityDate < today ≤ expiryDate` → `"SPL Exam Required"`
  - otherwise → the formatted `validityDate` (i.e. "valid until")

## localStorage

- **Key**: `conversionFormData`
- **Expiry**: 2 hours from the save timestamp (`STORAGE_EXPIRY = 2 * 60 * 60 * 1000`); read on mount and discarded (with `localStorage.removeItem`) if stale.
- **Debounce**: writes 500ms after the last change to any watched state.
- **Persisted**: `form` (every field, including `nationality` and `additionalRemarks` automatically — they're just more keys in the `form` object), `sortieRows`, `dgcaExamDetails`, `disclaimerAccepted`, `declarationAccepted`, plus a `timestamp`.
- **Not persisted**: `files` (actual `File` objects aren't JSON-serializable) and `fileErrors` — so a page reload within the 2-hour window restores all typed answers but the student must re-select every file upload.
- **Cleared**: on successful submission (`clearLocalStorage()` at the end of `handleSubmit`).

## Submission Flow

1. **Client-side gate**: blocks submit if `disclaimerAccepted` or `declarationAccepted` is false, or if any conditionally-required file is missing (the `requiredFiles` array is built inline in `handleSubmit`, mirroring the backend's `getRequiredFiles()` — see `Backend/backend.md` for a documented mismatch between the two).
2. **FormData assembly**: `form` is copied to `formWithFormattedDates`; the date-typed fields (`licenseValidity` unless `"Lifetime"`, `lastFlightDate`, `irCheckDate`, `signalReceptionDate`, `c172CheckrideDate`, `medicalValidity`, `policeVerificationDate`, `splIssueDate`, `splValidity`) are reformatted from `YYYY-MM-DD` to `DD/MM/YYYY`. Every key is appended to a `FormData`; `dgcaExams` is JSON-stringified, everything else appended as-is (this is why `nationality` and `additionalRemarks` need no special handling — they fall through as plain strings). `sortieRows` and `dgcaExamDetails` are separately reformatted and appended as JSON strings. Files are appended by field name.
3. **POST** `${VITE_API_URL}/api/submit-conversion`, `multipart/form-data`, 120s axios timeout.
4. On success, the UI shows a scripted sequence of status messages ("Generating your documents…", "Sending confirmation emails…", "Updating records…") each held for a hardcoded 2s — **these are cosmetic and not tied to real backend progress**.
5. **Polling loop**: GETs `${VITE_API_URL}/api/queue-status` once per second, up to **60 attempts**, looking for the returned `jobId` inside `jobs[]`. `"completed"` → done; `"failed"` → throws; `"processing"`/`"retrying"` → updates the on-screen status and keeps polling; a poll request itself failing (network hiccup) is swallowed and retried. See Known Issues for what happens when the job isn't found in the list.
6. On completion, shows the Thank You popup, resets all form state to `initialState`, clears `files`/`fileErrors`/checkboxes/`sortieRows`/`dgcaExamDetails`, calls `clearLocalStorage()`, resets the native `<form>`, and scrolls to top.

## Known Issues

- **The `ECONNABORTED` branch in `handleSubmit`'s `catch` is unreachable.** Axios attaches a `request` object to timeout errors too, so `else if (err.request)` (checked earlier in the `if/else if` chain) always catches timeouts first and shows the generic "Network error. Please check your internet connection." message. The dedicated timeout message ("Your data may still be processing…") never displays.
- **`if (!currentJob)` in the poll loop treats a missing job as success.** If `/api/queue-status` no longer lists the submitted `jobId` (for any reason — including one not anticipated by the UI), the loop sets `jobCompleted = true` and proceeds straight to the success popup, rather than distinguishing "already completed and removed from the queue" from "something went wrong and the job vanished."
