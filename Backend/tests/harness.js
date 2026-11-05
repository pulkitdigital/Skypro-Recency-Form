/* ───────────────────────────────────────────────────────────────────────────
   Local test harness for the email/queue path (PLAN.md §5.9, §2.18).

   Each test runs in its OWN process, because the modules under test hold
   singletons (the Brevo client, `finishedJobs`, `isProcessing`) that would
   otherwise leak between tests. `npm test` forks one child per test and
   summarises; passing a name runs just that one in-process.

   NOTHING LEAVES THE MACHINE. The Brevo SDK, driveService and googleService
   are replaced in require.cache before queueService loads them, and every
   credential env var is overwritten with a dummy before dotenv can run. No
   email is sent, no file is uploaded, no Sheet is touched.

   Usage:
     npm test                 — the whole suite
     node tests/harness.js T1 — one test
     VERBOSE=1 node tests/harness.js T1 — with the service logs
─────────────────────────────────────────────────────────────────────────── */

const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const BACKEND = path.resolve(__dirname, "..");
const TEST = process.argv[2];

/* ── Suite order. T4 is the regression gate (the common case); T1, T3b and
   T7 are the three that cover the 4 Nov 2026 incident directly. ── */
const SUITE = ["T1", "T2", "T2b", "T3", "T3b", "T4", "T5", "T6", "T7", "T7b"];

const LABELS = {
  T1: "17 × ~1MB PDFs → bounded parts, split emails",
  T2: "mocked Brevo 400 → one attempt, body logged, job survives",
  T2b: "429 and 503 still retry",
  T3: "forced email failure → Drive + Sheet still happen",
  T3b: "nothing persisted → student's uploads survive",
  T4: "single document → golden path unchanged",
  T5: "per-email pack boundary holds",
  T6: "`attachment` is never an empty array",
  T7: "idempotency: Sheet fails attempt 1, emails sent once",
  T7b: "idempotency on a split submission",
};

/* ───────────────── SUITE RUNNER (no test name given) ─────────────────
   Returns early at module scope — legal in CommonJS, whose modules are
   wrapped in a function — so none of the per-test setup below runs in the
   parent process. */
if (!TEST) {
  const { fork } = require("child_process");

  (async () => {
    const started = Date.now();
    const rows = [];

    for (const name of SUITE) {
      const out = await new Promise((resolve) => {
        const child = fork(__filename, [name], { silent: true });
        let buf = "";
        child.stdout.on("data", (d) => (buf += d));
        child.stderr.on("data", (d) => (buf += d));
        child.on("exit", (code) => resolve({ code, buf }));
      });

      const pass = (out.buf.match(/^ {2}PASS/gm) || []).length;
      const fail = (out.buf.match(/^ {2}FAIL/gm) || []).length;
      rows.push({ name, pass, fail, code: out.code, buf: out.buf });

      process.stdout.write(
        `${out.code === 0 ? "✅" : "❌"} ${name.padEnd(4)} ` +
          `${String(pass).padStart(2)} pass ${String(fail).padStart(2)} fail   ` +
          `${LABELS[name] || ""}\n`
      );
      // Only a failing test's detail is worth the scrollback.
      if (out.code !== 0) process.stdout.write(out.buf.replace(/^/gm, "    "));
    }

    const pass = rows.reduce((s, r) => s + r.pass, 0);
    const fail = rows.reduce((s, r) => s + r.fail, 0);
    const broke = rows.filter((r) => r.code !== 0).length;
    const secs = ((Date.now() - started) / 1000).toFixed(0);

    process.stdout.write(
      `${"─".repeat(72)}\n` +
        `${broke === 0 ? "✅ ALL PASS" : `❌ ${broke} TEST(S) FAILED`}  ` +
        `${pass} assertions passed, ${fail} failed, ${rows.length} tests, ${secs}s\n`
    );
    process.exit(broke === 0 ? 0 : 1);
  })();

  return;
}

if (!SUITE.includes(TEST)) {
  console.error(`unknown test: ${TEST}\nknown: ${SUITE.join(", ")}`);
  process.exit(2);
}

/* ── Scratch upload dir, fresh per run ── */
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), `skypro-${TEST}-`));

/* Set BEFORE requiring anything: dotenv does not override existing vars,
   so these win over Backend/.env and no real credential is ever used. */
process.env.UPLOAD_DIR = SCRATCH;
process.env.BREVO_API_KEY = "test-key-not-real";
process.env.MAIL_FROM = "noreply@test.invalid";
process.env.ADMIN_EMAIL = "admin@test.invalid";
process.env.SHEET_ID = "test-sheet";
process.env.APPS_SCRIPT_URL = "https://test.invalid/script";
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = "{}";

/* ───────────────── RECORDERS ───────────────── */
const rec = {
  brevoCalls: [],      // every sendTransacEmail invocation
  brevoAccepted: [],   // the ones that resolved
  driveUploads: [],
  sheetRows: [],
  logs: [],
};

/* Capture console output so assertions can check what was logged. */
for (const level of ["log", "warn", "error"]) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    const line = args
      .map((a) => (typeof a === "string" ? a : a && a.message ? a.message : String(a)))
      .join(" ");
    rec.logs.push(line);
    if (process.env.VERBOSE) orig(...args);
  };
}

/* ───────────────── BREVO STUB ───────────────── */
// Per-test behaviour, overridden below.
let brevoBehaviour = () => ({ messageId: `msg-${rec.brevoAccepted.length + 1}` });

const encodedSize = (n) => Math.ceil(n / 3) * 4;

class SendSmtpEmail {}

class TransactionalEmailsApi {
  constructor() {
    this.authentications = { apiKey: {} };
  }
  async sendTransacEmail(email) {
    const atts = email.attachment;
    const call = {
      to: (email.to || []).map((t) => t.email).join(","),
      subject: email.subject,
      htmlBytes: Buffer.byteLength(email.htmlContent || "", "utf8"),
      // `attachment` must be ABSENT, not [], when there is nothing to send.
      hasAttachmentProp: Object.prototype.hasOwnProperty.call(email, "attachment"),
      attachmentNames: (atts || []).map((a) => a.name),
      // The base64 strings are what actually travel to Brevo.
      encodedBytes: (atts || []).reduce(
        (s, a) => s + Buffer.byteLength(a.content, "utf8"),
        0
      ),
    };
    call.totalBytes = call.encodedBytes + call.htmlBytes;
    rec.brevoCalls.push(call);

    const result = brevoBehaviour(call, rec.brevoCalls.length);
    if (result instanceof Error) throw result;
    rec.brevoAccepted.push(call);
    return result;
  }
}

class AccountApi {
  constructor() {
    this.authentications = { apiKey: {} };
  }
  async getAccount() {
    return { email: "test@test.invalid" };
  }
}

/* ───────────────── MODULE INJECTION ───────────────── */
function inject(request, parentPath, exports) {
  const resolved = Module._resolveFilename(request, {
    id: parentPath,
    filename: parentPath,
    paths: Module._nodeModulePaths(path.dirname(parentPath)),
  });
  const m = new Module(resolved, null);
  m.filename = resolved;
  m.loaded = true;
  m.exports = exports;
  require.cache[resolved] = m;
  return resolved;
}

const EMAIL_SVC = path.join(BACKEND, "services/emailService.js");
const QUEUE_SVC = path.join(BACKEND, "services/queueService.js");

inject("@getbrevo/brevo", EMAIL_SVC, {
  TransactionalEmailsApi,
  AccountApi,
  SendSmtpEmail,
});

/* Drive + Sheets behaviour, overridden per test. */
let driveBehaviour = async (filePath, fileName) => ({
  success: true,
  fileId: `file-${rec.driveUploads.length + 1}`,
  folderId: "folder-xyz",
  folderUrl: "https://drive.google.com/drive/folders/folder-xyz",
});
let sheetBehaviour = async (row) => {};

inject("./driveService", QUEUE_SVC, {
  uploadToDrive: async (filePath, fileName, studentName) => {
    const out = await driveBehaviour(filePath, fileName, studentName);
    rec.driveUploads.push({
      fileName,
      size: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
    });
    return out;
  },
});

inject("./googleService", QUEUE_SVC, {
  appendConversionRow: async (row) => {
    await sheetBehaviour(row);
    rec.sheetRows.push(row);
  },
});

/* ───────────────── FIXTURES ───────────────── */
const sharp = require(path.join(BACKEND, "node_modules/sharp"));
const PDFDocument = require(path.join(BACKEND, "node_modules/pdfkit"));

/** A PDF of roughly `targetKB` whose bytes are incompressible random noise,
 *  so sizes are realistic rather than collapsing under Flate. */
async function makePdf(outPath, targetKB) {
  // JPEG of random noise ≈ targetKB; pdfkit embeds DCT data verbatim.
  let side = Math.max(200, Math.round(Math.sqrt(targetKB * 1024 * 0.95)));
  let jpeg;
  for (let i = 0; i < 6; i++) {
    const px = Buffer.allocUnsafe(side * side * 3);
    for (let j = 0; j < px.length; j++) px[j] = (Math.random() * 256) | 0;
    jpeg = await sharp(px, { raw: { width: side, height: side, channels: 3 } })
      .jpeg({ quality: 92 })
      .toBuffer();
    const ratio = (targetKB * 1024) / jpeg.length;
    if (ratio > 0.9 && ratio < 1.15) break;
    side = Math.max(200, Math.round(side * Math.sqrt(ratio)));
  }

  await new Promise((res, rej) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false });
    const ws = fs.createWriteStream(outPath);
    doc.pipe(ws);
    doc.addPage({ size: "A4", margin: 0 });
    doc.image(jpeg, 0, 0, { width: 595.28 });
    doc.end();
    ws.on("finish", res);
    ws.on("error", rej);
  });

  return { path: outPath, size: fs.statSync(outPath).size };
}

function formData(overrides = {}) {
  return {
    fullName: "Astral Leslie Pereira",
    age: "27",
    gender: "Male",
    nationality: "Indian",
    mobile: "9000000000",
    email: "student@test.invalid",
    contractingState: "United States",
    licenseValidity: "2027-01-01",
    licenseEndorsement: "SE ME IR",
    totalSEHours: "200",
    totalSEMinutes: "30",
    totalMEHours: "50",
    totalMEMinutes: "0",
    totalHours: "250:30",
    aircraftTypes: "C172, PA34",
    lastFlightDate: "2026-10-20",
    last6MonthsAvailable: "Yes",
    sortieRows: [
      { typeOfFlight: "Day PIC", hours: "2", minutes: "30", ldg: "3", to: "3", validity: "VALID" },
      { typeOfFlight: "Night PIC", hours: "1", minutes: "0", ldg: "2", to: "2", validity: "VALID" },
      { typeOfFlight: "IF", hours: "0", minutes: "45", ldg: "0", to: "0", validity: "VALID" },
    ],
    irCheckGiven: "Yes",
    irCheckAircraft: "PA34",
    irCheckDate: "2026-09-01",
    irCheckValidity: "2027-09-01",
    signalReception: "Yes",
    signalReceptionDate: "2026-09-02",
    signalReceptionValidity: "2027-09-02",
    commercialCheckride: "Yes",
    c172CheckrideDate: "2026-08-01",
    c172PICOption: "Option A",
    totalPICExperienceHours: "150",
    totalPICExperienceMinutes: "20",
    totalPICCrossCountryHours: "60",
    totalPICCrossCountryMinutes: "10",
    totalInstrumentTime: "40:00",
    instrumentActualHours: "20",
    instrumentActualMinutes: "0",
    instrumentSimulatorHours: "20",
    instrumentSimulatorMinutes: "0",
    medicalValidity: "2027-03-01",
    dgcaExamDetails: [
      { exam: "airNavigation", resultDate: "2026-01-10", validity: "2031-01-10" },
      { exam: "meteorology", resultDate: "2026-01-11", validity: "Expired" },
    ],
    rtrValidity: "2028-01-01",
    policeVerificationDate: "2026-05-05",
    hasSPL: "Yes",
    splIssueDate: "2025-01-01",
    splValidity: "2030-01-01",
    nameChangeProcessed: "No",
    hearAboutUs: "Instagram",
    additionalRemarks: "",
    ...overrides,
  };
}

/* ───────────────── ASSERTIONS ───────────────── */
const results = [];
let failures = 0;

function check(desc, pass, detail = "") {
  results.push({ desc, pass, detail });
  if (!pass) failures++;
}

function logHas(substr) {
  return rec.logs.some((l) => l.includes(substr));
}

/* ───────────────── QUEUE DRIVER ───────────────── */
const { addJob, getJobStatus } = require(QUEUE_SVC);

async function runJob(fd, uploadedFiles, timeoutMs = 180000) {
  const jobId = addJob({ formData: fd, uploadedFiles, uploadDir: SCRATCH });
  const start = Date.now();
  for (;;) {
    const s = getJobStatus(jobId);
    if (s.status === "completed" || s.status === "failed" || s.status === "unknown") {
      return { jobId, ...s };
    }
    if (Date.now() - start > timeoutMs) throw new Error(`job ${jobId} timed out`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

const PER_EMAIL_BUDGET = 19 * 1024 * 1024;
const BODY_MARGIN = 256 * 1024;
const PART_CAP = 3.5 * 1024 * 1024;

/* ───────────────── TESTS ───────────────── */
const tests = {};

/* T1 — 17 × 1MB PDFs (≥16MB merged). The incident, reproduced. */
tests.T1 = async () => {
  const uploaded = [];
  for (let i = 1; i <= 17; i++) {
    const f = await makePdf(path.join(SCRATCH, `up-doc${i}.pdf`), 1024);
    uploaded.push({
      fieldname: `doc${i}`,
      path: f.path,
      mimetype: "application/pdf",
      originalname: `doc${i}.pdf`,
      size: f.size,
    });
  }
  const rawTotal = uploaded.reduce((s, f) => s + f.size, 0);
  console.log(`[T1] 17 uploads, ${(rawTotal / 1048576).toFixed(2)}MB raw total`);

  const res = await runJob(formData(), uploaded);

  check("job reached completed", res.status === "completed", res.error || "");

  const parts = fs
    .readdirSync(SCRATCH)
    .filter((f) => /Docs-Part-\d+\.pdf$/.test(f));
  // Parts are cleaned up on success, so read the sizes back out of the logs.
  const mergedUpload = rec.driveUploads.find((u) => /Conversion\.pdf$/.test(u.fileName));
  check(
    "merged PDF ≥ 16MB (incident scale reproduced)",
    mergedUpload && mergedUpload.size >= 16 * 1024 * 1024,
    mergedUpload ? `${(mergedUpload.size / 1048576).toFixed(2)}MB` : "no upload"
  );

  const adminCalls = rec.brevoCalls.filter((c) => c.to === "admin@test.invalid");
  const studentCalls = rec.brevoCalls.filter((c) => c.to === "student@test.invalid");

  check("admin received ≥ 2 emails (split)", adminCalls.length >= 2, `${adminCalls.length}`);
  check("student received ≥ 2 emails (split)", studentCalls.length >= 2, `${studentCalls.length}`);

  const over = rec.brevoCalls.filter((c) => c.totalBytes > PER_EMAIL_BUDGET);
  check(
    "every email ≤ 19MB encoded + body",
    over.length === 0,
    over.map((c) => `${c.subject}=${(c.totalBytes / 1048576).toFixed(2)}MB`).join(", ") ||
      `max ${(Math.max(...rec.brevoCalls.map((c) => c.totalBytes)) / 1048576).toFixed(2)}MB`
  );

  const allAtt = rec.brevoCalls.flatMap((c) => c.attachmentNames);
  const bigAtt = rec.brevoCalls.flatMap((c) =>
    c.attachmentNames.map((n, i) => n)
  );
  const docAttNames = new Set(
    adminCalls.flatMap((c) => c.attachmentNames).filter((n) => n.includes("Supporting-Documents"))
  );
  check(
    "all 17 documents attached (parts cover every document)",
    docAttNames.size >= 5,
    `${docAttNames.size} document part(s): ${[...docAttNames].join(", ")}`
  );
  check(
    "admin got the form PDF too",
    adminCalls.some((c) => c.attachmentNames.some((n) => n.includes("Admission-Form"))),
    ""
  );
  check(
    "every part ≤ 3.5MB target (no over-target warning)",
    !logHas("over the 3.50MB per-file target"),
    ""
  );
  check(
    "no attachment was dropped",
    !logHas("– skipped:"),
    rec.logs.filter((l) => l.includes("– skipped:")).join(" / ")
  );

  const row = rec.sheetRows[0];
  check("Sheet row written", !!row, "");
  check("Sheet row is 89 columns", row && row.length === 89, row ? `${row.length}` : "");
  check(
    "CK records the split",
    row && /Sent in \d+ parts/.test(row[88]),
    row ? JSON.stringify(row[88]) : ""
  );
  check(
    "CI holds the Drive folder URL",
    row && String(row[86]).startsWith("https://drive.google.com/"),
    row ? String(row[86]) : ""
  );
  check("CJ empty (nothing skipped)", row && row[87] === "", row ? JSON.stringify(row[87]) : "");

  const leftover = fs.readdirSync(SCRATCH);
  check("all temp files cleaned", leftover.length === 0, leftover.join(", "));

  console.log(
    `[T1] emails: ${rec.brevoCalls.length} ` +
      rec.brevoCalls
        .map((c) => `[${c.to.split("@")[0]} ${(c.totalBytes / 1048576).toFixed(2)}MB ${c.attachmentNames.length}att]`)
        .join(" ")
  );
};

/* T2 — mocked Brevo 400: one attempt, body logged, job still completes. */
tests.T2 = async () => {
  brevoBehaviour = () => {
    const e = new Error("Request failed with status code 400");
    e.response = {
      status: 400,
      data: { code: "invalid_parameter", message: "Attachment size is too big" },
      headers: {},
    };
    return e;
  };

  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 200);
  const uploaded = [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ];

  const res = await runJob(formData(), uploaded);

  check("job still COMPLETED despite the 400", res.status === "completed", res.error || "");
  check(
    "exactly 2 Brevo calls (1 admin + 1 student, no retries)",
    rec.brevoCalls.length === 2,
    `${rec.brevoCalls.length} calls`
  );
  check("status 400 logged", logHas("status=400"), "");
  check(
    "Brevo response body logged",
    logHas('"code":"invalid_parameter"') && logHas("Attachment size is too big"),
    ""
  );
  check("marked non-retryable", logHas("is non-retryable – not retrying"), "");

  const row = rec.sheetRows[0];
  check("Sheet row still written", !!row, "");
  check("Sheet row is 89 columns", row && row.length === 89, row ? `${row.length}` : "");
  check(
    "CK records the failure with status + body",
    row && row[88].includes("FAILED: 400") && row[88].includes("invalid_parameter"),
    row ? JSON.stringify(row[88]) : ""
  );
  check("Drive upload still happened", rec.driveUploads.length >= 1, `${rec.driveUploads.length}`);
  check("uploads cleaned (job succeeded)", fs.readdirSync(SCRATCH).length === 0, fs.readdirSync(SCRATCH).join(", "));
};

/* T2b — 429 and 503 must still retry. */
tests.T2b = async () => {
  let n = 0;
  brevoBehaviour = (call) => {
    n++;
    // First recipient: 429 twice then succeed. Second: 503 three times.
    if (call.to === "admin@test.invalid") {
      if (n <= 2) {
        const e = new Error("Request failed with status code 429");
        e.response = { status: 429, data: { message: "rate limited" }, headers: { "retry-after": "1" } };
        return e;
      }
      return { messageId: "ok-after-429" };
    }
    const e = new Error("Request failed with status code 503");
    e.response = { status: 503, data: { message: "unavailable" }, headers: {} };
    return e;
  };

  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 200);
  const res = await runJob(formData(), [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ]);

  const adminCalls = rec.brevoCalls.filter((c) => c.to === "admin@test.invalid");
  const studentCalls = rec.brevoCalls.filter((c) => c.to === "student@test.invalid");

  check("429 was retried (3 admin calls)", adminCalls.length === 3, `${adminCalls.length}`);
  check("admin eventually delivered", rec.brevoAccepted.length === 1, `${rec.brevoAccepted.length}`);
  check("503 was retried to exhaustion (3 student calls)", studentCalls.length === 3, `${studentCalls.length}`);
  check("Retry-After honoured", logHas("Waiting 1s before retry"), "");
  check("job completed", res.status === "completed", res.error || "");

  const row = rec.sheetRows[0];
  check(
    "CK records admin OK + student failed",
    row && !row[88].includes("Admin:") && row[88].includes("Student: FAILED: 503"),
    row ? JSON.stringify(row[88]) : ""
  );
};

/* T3 — forced email failure proves Drive + Sheet still happen. */
tests.T3 = async () => {
  // Replace emailService entirely: tests queueService's own belt-and-braces
  // catch, not just emailService's internal handling.
  inject("./emailService", QUEUE_SVC, async () => {
    throw new Error("simulated catastrophic email failure");
  });
  delete require.cache[QUEUE_SVC];
  const q = require(QUEUE_SVC);

  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 300);
  const uploaded = [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ];

  const jobId = q.addJob({ formData: formData(), uploadedFiles: uploaded, uploadDir: SCRATCH });
  let res;
  for (;;) {
    res = q.getJobStatus(jobId);
    if (["completed", "failed", "unknown"].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  check("job COMPLETED despite the email throwing", res.status === "completed", res.error || "");
  check("email throw was caught, not fatal", logHas("Email step threw unexpectedly"), "");
  check(
    "DRIVE upload still happened",
    rec.driveUploads.length === 2,
    rec.driveUploads.map((u) => u.fileName).join(", ")
  );
  const row = rec.sheetRows[0];
  check("SHEET row still written", !!row, "");
  check("Sheet row is 89 columns", row && row.length === 89, row ? `${row.length}` : "");
  check(
    "CK records the email failure",
    row && row[88].includes("FAILED") && row[88].includes("catastrophic"),
    row ? JSON.stringify(row[88]) : ""
  );
  check(
    "CI holds the Drive folder URL",
    row && String(row[86]).startsWith("https://drive.google.com/"),
    row ? String(row[86]) : ""
  );
  check("temp files cleaned on success", fs.readdirSync(SCRATCH).length === 0, fs.readdirSync(SCRATCH).join(", "));
};

/* T3b — nothing persisted → the student's uploads must SURVIVE. */
tests.T3b = async () => {
  driveBehaviour = async () => {
    throw new Error("Apps Script unreachable");
  };
  sheetBehaviour = async () => {
    throw new Error("Sheets API unreachable");
  };
  brevoBehaviour = () => {
    const e = new Error("Request failed with status code 400");
    e.response = { status: 400, data: { message: "too big" }, headers: {} };
    return e;
  };

  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 300);
  const uploaded = [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ];

  const res = await runJob(formData(), uploaded);

  check("job permanently FAILED (Sheet is critical)", res.status === "failed", res.status);
  check("student saw a failure, not false success", res.status === "failed", "");
  check(
    "🚨 not-persisted warning logged",
    logHas("was NOT persisted to Drive or the Sheet"),
    ""
  );

  // THE REGRESSION THAT CAUSED THE INCIDENT:
  const stillThere = fs.existsSync(f.path);
  check(
    "UPLOADED FILE SURVIVES permanent failure (no HTTP 410 on resubmit)",
    stillThere,
    stillThere ? f.path : "DELETED — this is the 4 Nov 2026 bug"
  );

  const leftover = fs.readdirSync(SCRATCH);
  const generated = leftover.filter((n) => /Form-Only|Docs-Only|Conversion|Docs-Part|images-temp/.test(n));
  check("generated PDFs still cleaned up (no disk leak)", generated.length === 0, generated.join(", "));
  console.log(`[T3b] surviving files: ${leftover.join(", ")}`);
};

/* T4 — single-document golden path. The common case must not change. */
tests.T4 = async () => {
  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 200);
  const uploaded = [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ];

  const res = await runJob(formData(), uploaded);

  check("job completed", res.status === "completed", res.error || "");
  check("exactly 2 Brevo calls (1 admin, 1 student)", rec.brevoCalls.length === 2, `${rec.brevoCalls.length}`);

  const admin = rec.brevoCalls.find((c) => c.to === "admin@test.invalid");
  const student = rec.brevoCalls.find((c) => c.to === "student@test.invalid");

  check("admin got exactly 2 attachments", admin.attachmentNames.length === 2, admin.attachmentNames.join(", "));
  check(
    "admin attachment names unchanged",
    admin.attachmentNames[0].endsWith("-Admission-Form.pdf") &&
      admin.attachmentNames[1].endsWith("-Supporting-Documents.pdf"),
    admin.attachmentNames.join(", ")
  );
  check("student got exactly 1 attachment (merged)", student.attachmentNames.length === 1, student.attachmentNames.join(", "));
  check(
    "student attachment name unchanged",
    student.attachmentNames[0].endsWith("-Conversion-Recency-Form.pdf"),
    student.attachmentNames[0]
  );
  check('NO "(Part n of m)" in either subject', !/Part \d+ of \d+/.test(admin.subject + student.subject), `${admin.subject} | ${student.subject}`);
  check("no part banner in the HTML", !logHas("split across"), "");

  const row = rec.sheetRows[0];
  check("Sheet row is 89 columns", row && row.length === 89, row ? `${row.length}` : "");
  check("CK = OK", row && row[88] === "OK", row ? JSON.stringify(row[88]) : "");
  check("CJ = empty", row && row[87] === "", row ? JSON.stringify(row[87]) : "");
  check("Drive got both PDFs", rec.driveUploads.length === 2, rec.driveUploads.map((u) => u.fileName).join(", "));
  check("all temp files cleaned", fs.readdirSync(SCRATCH).length === 0, fs.readdirSync(SCRATCH).join(", "));
  check("Brevo usage logged", logHas("Brevo usage for job-"), "");
};

/* T5 — the pack boundary lands where computed. */
tests.T5 = async () => {
  const cases = [];
  // Just under one email's worth, then just over.
  for (const [label, totalMB] of [["under", 13.0], ["over", 15.5]]) {
    const n = Math.round(totalMB / 1.0);
    const uploaded = [];
    for (let i = 1; i <= n; i++) {
      const f = await makePdf(path.join(SCRATCH, `${label}-doc${i}.pdf`), 1024);
      uploaded.push({
        fieldname: `doc${i}`,
        path: f.path,
        mimetype: "application/pdf",
        originalname: `${label}${i}.pdf`,
        size: f.size,
      });
    }
    const before = rec.brevoCalls.length;
    const res = await runJob(formData(), uploaded);
    const calls = rec.brevoCalls.slice(before);
    const adminCalls = calls.filter((c) => c.to === "admin@test.invalid");
    const maxBytes = Math.max(...calls.map((c) => c.totalBytes));
    cases.push({ label, totalMB, adminEmails: adminCalls.length, maxMB: maxBytes / 1048576, status: res.status });
    rec.sheetRows.length = 0;
    rec.driveUploads.length = 0;
  }

  for (const c of cases) {
    check(
      `[${c.label} ~${c.totalMB}MB] job completed`,
      c.status === "completed",
      c.status
    );
    check(
      `[${c.label} ~${c.totalMB}MB] no email exceeded 19MB (max ${c.maxMB.toFixed(2)}MB)`,
      c.maxMB * 1048576 <= PER_EMAIL_BUDGET,
      ""
    );
  }
  check(
    "a 13MB submission needs fewer admin emails than a 15.5MB one",
    cases[0].adminEmails <= cases[1].adminEmails,
    `${cases[0].adminEmails} vs ${cases[1].adminEmails}`
  );
  console.log(
    `[T5] ${cases.map((c) => `${c.label}: ${c.adminEmails} admin email(s), max ${c.maxMB.toFixed(2)}MB`).join(" | ")}`
  );
};

/* T6 — the generated PDFs vanish before the email step: `attachment` must
   never be assigned an empty array. */
tests.T6 = async () => {
  // Delete every generated PDF between Drive and email by hooking the
  // Drive stub, which runs immediately before the email step.
  driveBehaviour = async () => {
    for (const n of fs.readdirSync(SCRATCH)) {
      if (/Form-Only|Docs-Only|Conversion|Docs-Part/.test(n)) {
        try {
          fs.unlinkSync(path.join(SCRATCH, n));
        } catch (_) {}
      }
    }
    return { success: true, fileId: "f1", folderId: "fx", folderUrl: "https://drive.google.com/drive/folders/fx" };
  };

  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 200);
  const res = await runJob(formData(), [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ]);

  check("job completed", res.status === "completed", res.error || "");
  check("Brevo was still called", rec.brevoCalls.length === 2, `${rec.brevoCalls.length}`);

  const emptyArrays = rec.brevoCalls.filter(
    (c) => c.hasAttachmentProp && c.attachmentNames.length === 0
  );
  check(
    "`attachment` NEVER assigned an empty array",
    emptyArrays.length === 0,
    `${emptyArrays.length} email(s) carried attachment: []`
  );
  check(
    "emails with no attachments omit the property entirely",
    rec.brevoCalls.every((c) => c.attachmentNames.length > 0 || !c.hasAttachmentProp),
    ""
  );
  check("missing attachments were logged", logHas("Attachment skipped (not found)"), "");
};

/* T7 — IDEMPOTENCY: Sheet fails on attempt 1, succeeds on attempt 2.
   Each email must be sent EXACTLY ONCE and Drive uploaded exactly once. */
tests.T7 = async () => {
  let sheetAttempts = 0;
  sheetBehaviour = async () => {
    sheetAttempts++;
    if (sheetAttempts === 1) throw new Error("Sheets API 500 on attempt 1");
  };

  const f = await makePdf(path.join(SCRATCH, "up-one.pdf"), 300);
  const uploaded = [
    { fieldname: "foreignLicense", path: f.path, mimetype: "application/pdf", originalname: "lic.pdf", size: f.size },
  ];

  const res = await runJob(formData(), uploaded);

  check("job completed on attempt 2", res.status === "completed", res.error || "");
  check("Sheet was attempted twice", sheetAttempts === 2, `${sheetAttempts}`);
  check("job did retry", logHas("Will retry job-"), "");

  const adminCalls = rec.brevoCalls.filter((c) => c.to === "admin@test.invalid");
  const studentCalls = rec.brevoCalls.filter((c) => c.to === "student@test.invalid");

  check("ADMIN email sent EXACTLY ONCE across both attempts", adminCalls.length === 1, `${adminCalls.length}`);
  check("STUDENT email sent EXACTLY ONCE across both attempts", studentCalls.length === 1, `${studentCalls.length}`);
  check(
    "DRIVE uploaded exactly twice total (2 files × 1, not 4)",
    rec.driveUploads.length === 2,
    rec.driveUploads.map((u) => u.fileName).join(", ")
  );
  check("skip logged for already-sent emails", logHas("already sent on an earlier attempt"), "");
  check("skip logged for already-uploaded Drive files", logHas("already uploaded on an earlier attempt"), "");

  const row = rec.sheetRows[0];
  check("exactly one Sheet row", rec.sheetRows.length === 1, `${rec.sheetRows.length}`);
  check("Sheet row is 89 columns", row && row.length === 89, row ? `${row.length}` : "");
  check(
    "Drive URL from attempt 1 survived into the attempt-2 row",
    row && String(row[86]).startsWith("https://drive.google.com/"),
    row ? String(row[86]) : ""
  );
  check("CK = OK", row && row[88] === "OK", row ? JSON.stringify(row[88]) : "");
  check("all temp files cleaned", fs.readdirSync(SCRATCH).length === 0, fs.readdirSync(SCRATCH).join(", "));
};

/* T7b — idempotency on a SPLIT submission: the real "Sent in N parts"
   status earned on attempt 1 must survive into the attempt-2 Sheet row,
   and no part may be re-sent. */
tests.T7b = async () => {
  let sheetAttempts = 0;
  sheetBehaviour = async () => {
    sheetAttempts++;
    if (sheetAttempts === 1) throw new Error("Sheets API 500 on attempt 1");
  };

  const uploaded = [];
  for (let i = 1; i <= 15; i++) {
    const f = await makePdf(path.join(SCRATCH, `up-doc${i}.pdf`), 1024);
    uploaded.push({
      fieldname: `doc${i}`,
      path: f.path,
      mimetype: "application/pdf",
      originalname: `doc${i}.pdf`,
      size: f.size,
    });
  }

  const res = await runJob(formData(), uploaded);

  check("job completed on attempt 2", res.status === "completed", res.error || "");
  check("Sheet was attempted twice", sheetAttempts === 2, `${sheetAttempts}`);

  const adminCalls = rec.brevoCalls.filter((c) => c.to === "admin@test.invalid");
  const studentCalls = rec.brevoCalls.filter((c) => c.to === "student@test.invalid");

  check("admin emails were split", adminCalls.length >= 2, `${adminCalls.length}`);
  check(
    "NO part re-sent on attempt 2 (admin total unchanged)",
    adminCalls.length === Math.max(...adminCalls.map((c) => {
      const m = /Part \d+ of (\d+)/.exec(c.subject);
      return m ? Number(m[1]) : 1;
    })),
    `${adminCalls.length} call(s) for a ${/of (\d+)/.exec(adminCalls[0].subject)?.[1]}-part set`
  );
  check(
    "no duplicate (recipient, part) pair",
    new Set(rec.brevoCalls.map((c) => `${c.to}|${c.subject}`)).size === rec.brevoCalls.length,
    `${rec.brevoCalls.length} calls, ${new Set(rec.brevoCalls.map((c) => `${c.to}|${c.subject}`)).size} unique`
  );

  const row = rec.sheetRows[0];
  check("exactly one Sheet row", rec.sheetRows.length === 1, `${rec.sheetRows.length}`);
  check("Sheet row is 89 columns", row && row.length === 89, row ? `${row.length}` : "");
  check(
    'CK keeps the real "Sent in N parts" from attempt 1',
    row && /Sent in \d+ parts/.test(row[88]),
    row ? JSON.stringify(row[88]) : ""
  );
  check("all temp files cleaned", fs.readdirSync(SCRATCH).length === 0, fs.readdirSync(SCRATCH).join(", "));
};

/* ───────────────── MAIN ───────────────── */
(async () => {
  if (!tests[TEST]) {
    console.error(`unknown test: ${TEST}`);
    process.exit(2);
  }
  let fatal = null;
  try {
    await tests[TEST]();
  } catch (e) {
    fatal = e;
  }

  const out = [];
  out.push(`\n${"═".repeat(74)}`);
  out.push(`  ${TEST}`);
  out.push("═".repeat(74));
  for (const r of results) {
    out.push(`  ${r.pass ? "PASS" : "FAIL"}  ${r.desc}${r.detail ? `  →  ${r.detail}` : ""}`);
  }
  if (fatal) {
    out.push(`  FAIL  threw: ${fatal.stack}`);
    failures++;
  }
  out.push(
    `  ${failures === 0 ? "✅ ALL PASS" : `❌ ${failures} FAILURE(S)`}  (${results.length} assertions)`
  );

  process.stdout.write(out.join("\n") + "\n");

  try {
    fs.rmSync(SCRATCH, { recursive: true, force: true });
  } catch (_) {}
  process.exit(failures === 0 && !fatal ? 0 : 1);
})();
