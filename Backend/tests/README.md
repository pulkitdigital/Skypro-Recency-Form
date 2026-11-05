# Backend tests

One harness covering the email and queue path — the code changed in response to the
4 Nov 2026 incident (PLAN.md §2.18) and the fix described in PLAN.md §5.9.

```bash
cd Backend
npm test                            # the whole suite
node tests/harness.js T1            # one test
VERBOSE=1 node tests/harness.js T1  # with the service logs
```

Exit code is 0 only if every test passes.

## Nothing leaves the machine

The harness replaces three modules in `require.cache` **before** `queueService` loads them:

| Replaced | With |
|---|---|
| `@getbrevo/brevo` | a stub recording every `sendTransacEmail` payload |
| `./driveService` | a stub recording every upload |
| `./googleService` | a stub recording every appended row |

It also overwrites `BREVO_API_KEY`, `MAIL_FROM`, `ADMIN_EMAIL`, `SHEET_ID`,
`APPS_SCRIPT_URL` and `GOOGLE_SERVICE_ACCOUNT_JSON` with dummies before `dotenv` runs
(`dotenv` does not override variables that are already set), and points `UPLOAD_DIR` at a
fresh `mkdtemp` directory that is removed afterwards.

**No email is sent, no file is uploaded, no Sheet is touched, and `Backend/uploads` is never
written to.** The real `pdfGenerator` runs unmodified — the PDFs are genuine.

Each test runs in its own forked process, because the modules under test hold singletons
(the Brevo client, `finishedJobs`, `isProcessing`) that would leak between tests.

## The tests

| | What it proves | Why it exists |
|---|---|---|
| **T1** | 17 × ~1MB PDFs → ~17.6MB merged → size-bounded parts, split across emails, every document attached, no email over 19MB encoded | the incident, at a larger scale than the real one |
| **T2** | a Brevo 400 produces **exactly one** call per email, logs `status=` and the response body, and the job still reaches `completed` with its Sheet row written | the old code made 9 doomed calls and failed the job |
| **T2b** | `429` retries (honouring `Retry-After`) and `5xx` retries to exhaustion, while one recipient failing leaves the other `OK` | "no retry on 4xx" must not become "no retry at all" |
| **T3** | with the email step throwing outright, the Drive upload and the Sheet row **still happen** | email must not be able to lose an application |
| **T3b** | when Drive, Sheet and Brevo all fail, the student's uploaded files are **still on disk** | deleting them is what caused the HTTP 410 on resubmit |
| **T4** | a single document produces the same two admin attachments, the same merged PDF, the same filenames, no `(Part n of m)`, `CK = OK` | **regression gate** — the common case must not change |
| **T5** | a 13MB and a 15.5MB submission both stay inside the per-email budget, and the larger needs more emails | the pack boundary lands where it is computed |
| **T6** | when the generated PDFs vanish before the email step, `attachment` is never assigned `[]` | an empty array is its own latent 400 |
| **T7** | a Sheet failure on attempt 1 followed by success on attempt 2 sends each email **exactly once** and uploads to Drive **exactly once** | retries must not duplicate side effects |
| **T7b** | the same, on a split submission: no part is re-sent, and the `Sent in 2 parts` status earned on attempt 1 survives into the attempt-2 row | T7 at the scale where it is hardest |

Every test also asserts the Sheet row is **89 values** wide (A→CK), since `buildSheetRow`
writes positionally and a length change would corrupt the live sheet silently.

## Runtime and memory

The suite takes roughly 2–4 minutes, almost all of it in T1, T5 and T7b generating real
multi-megabyte PDFs. Peak RSS on the T1 path measured ~192MB locally, which includes the
harness's own fixture generation (random-noise JPEGs through `sharp`) and so overstates what
the job costs in production. Worth re-checking against PLAN.md §9.2 if the Render plan stays
at 512MB.

## What this does NOT cover

PLAN.md §9.0 still stands. Nothing here exercises the real Brevo API, the real Sheet (or
whether its header row matches the 89 positions), or the deployed Apps Script. These are
stub-level tests of our own logic, not an integration pass.
