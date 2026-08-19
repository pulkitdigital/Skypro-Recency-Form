// // services/queueService.js  ─  race-condition-free job queue
// const generatePDF = require("./pdfGenerator");
// const sendAdminEmail = require("./emailService");
// const { appendConversionRow } = require("./googleService");
// const { uploadToDrive } = require("./driveService");
// const fs = require("fs");

// /* ===============================
//    QUEUE STATE
// ================================ */
// const jobQueue = [];
// let isProcessing = false;
// const MAX_QUEUE_SIZE = 50;

// /* ===============================
//    TERMINAL JOB REGISTRY
//    jobId → { status, error, finishedAt }
//    Written immediately before a job leaves jobQueue (success or permanent
//    failure), so its terminal state is observable after it's shifted out.
//    Entries expire after ~30 minutes so this map can't grow unbounded.
// ================================ */
// const finishedJobs = new Map();
// const FINISHED_JOB_TTL_MS = 30 * 60 * 1000;
// const FINISHED_JOB_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

// function recordFinishedJob(jobId, status, error) {
//   finishedJobs.set(jobId, { status, error: error || null, finishedAt: Date.now() });
// }

// setInterval(() => {
//   const cutoff = Date.now() - FINISHED_JOB_TTL_MS;
//   for (const [id, entry] of finishedJobs) {
//     if (entry.finishedAt < cutoff) finishedJobs.delete(id);
//   }
// }, FINISHED_JOB_SWEEP_INTERVAL_MS);

// /* ===============================
//    PUBLIC: addJob
// ================================ */
// function addJob(jobData) {
//   if (jobQueue.length >= MAX_QUEUE_SIZE) {
//     throw new Error(
//       `Queue full (${MAX_QUEUE_SIZE} jobs). Please try again later.`
//     );
//   }

//   const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

//   jobQueue.push({
//     id: jobId,
//     data: jobData,
//     status: "pending",
//     createdAt: new Date(),
//     attempts: 0,
//   });

//   console.log(`✅ Job added: ${jobId}  (queue length: ${jobQueue.length})`);

//   if (!isProcessing) {
//     setImmediate(() => processQueue());
//   }

//   return jobId;
// }

// /* ===============================
//    QUEUE PROCESSOR
// ================================ */
// async function processQueue() {
//   if (isProcessing) {
//     console.log("⏭️  Queue already running – skipping duplicate call");
//     return;
//   }

//   isProcessing = true;
//   console.log("🚀 Queue processor started");

//   while (jobQueue.length > 0) {
//     const job = jobQueue[0];

//     try {
//       console.log(`🔄 Processing ${job.id}  (attempt ${job.attempts + 1}/3)`);
//       job.status = "processing";
//       job.attempts++;

//       await processJob(job.data);

//       job.status = "completed";
//       console.log(`✅ Completed ${job.id}`);
//       recordFinishedJob(job.id, "completed", null);
//       jobQueue.shift();

//     } catch (err) {
//       console.error(`❌ Failed ${job.id}:`, err.message);

//       if (job.attempts < 3) {
//         job.status = "retrying";
//         const wait = Math.min(job.attempts * 5000, 30000);
//         console.log(
//           `🔄 Will retry ${job.id} in ${wait / 1000}s  (${3 - job.attempts} attempts left)`
//         );
//         jobQueue.push(jobQueue.shift()); // move to end of queue
//         await delay(wait);

//       } else {
//         job.status = "failed";
//         job.error = err.message;
//         console.error(`💀 Job ${job.id} permanently failed after 3 attempts`);

//         // Cleanup uploaded files + any generated PDFs from the last attempt
//         // (§5.6/§2.4) to avoid disk leak
//         cleanupFiles([
//           ...(job.data.uploadedFiles || []).map((f) => f.path),
//           ...(job.data.generatedPdfPaths
//             ? Object.values(job.data.generatedPdfPaths)
//             : []),
//         ]);

//         recordFinishedJob(job.id, "failed", job.error);
//         jobQueue.shift();
//       }
//     }
//   }

//   isProcessing = false;
//   console.log("🏁 Queue processing completed");
// }

// /* ===============================
//    CORE JOB

//    KEY FIX: No try/finally here.
//    - On SUCCESS  → all steps complete → cleanup runs at bottom
//    - On FAILURE  → error thrown → queue catches it → retry with files still intact
//    - On PERMANENT FAILURE (3 attempts) → queue processor cleans uploaded files
// ================================ */
// async function processJob(jobData) {
//   const { formData, uploadedFiles } = jobData;

//   // §5.6/§2.4: a retried job re-enters processJob and generates a fresh
//   // set of PDFs (new Date.now() in the filename each time), so without
//   // this, only the *last* attempt's PDFs would ever be known to the
//   // permanent-failure handler — every earlier failed attempt's 3 PDFs
//   // would leak regardless. Clean up the previous attempt's PDFs before
//   // generating this attempt's.
//   if (jobData.generatedPdfPaths) {
//     cleanupFiles(Object.values(jobData.generatedPdfPaths));
//     jobData.generatedPdfPaths = null;
//   }

//   // 1️⃣  Generate PDF
//   console.log("📄 Generating PDF…");
//   const pdfResult = await generatePDF(formData, uploadedFiles);

//   if (!pdfResult || typeof pdfResult !== "object") {
//     throw new Error("PDF generation failed – invalid return value");
//   }

//   const { formPdfPath, docsPdfPath, mergedPdfPath } = pdfResult;

//   // Non-fatal outcomes recorded on the Sheet row so they stop being
//   // invisible (§2.11 and the silent-drop cases). None of these fail the job.
//   const skippedFiles = pdfResult.skippedFiles || [];
//   if (skippedFiles.length > 0) {
//     console.error(
//       `⚠️  DOCUMENTS MISSING FROM PDF for ${formData.fullName}: ${skippedFiles.join(", ")}`
//     );
//   }
//   let driveStatus = "OK";
//   let emailAttachmentStatus = "OK";

//   // §5.6/§2.4: hoist onto jobData (survives past this function's local
//   // scope) so that if a later step throws, the permanent-failure handler
//   // in processQueue can still find and delete these generated PDFs instead
//   // of leaking them.
//   jobData.generatedPdfPaths = { formPdfPath, docsPdfPath, mergedPdfPath };

//   if (!formPdfPath || !fs.existsSync(formPdfPath)) {
//     throw new Error("PDF generation failed – form PDF file not found");
//   }
//   if (!mergedPdfPath || !fs.existsSync(mergedPdfPath)) {
//     throw new Error("PDF generation failed – merged PDF file not found");
//   }

//   console.log(`✅ Form PDF   : ${formPdfPath}`);
//   console.log(`✅ Merged PDF : ${mergedPdfPath}`);

//   // 2️⃣  Send emails
//   console.log("📧 Sending emails…");
//   const emailResult = await sendAdminEmail({
//     formData,
//     pdfPath: pdfResult,
//     uploadedFiles: [],
//   });
//   console.log("✅ Emails sent");

//   const skippedAttachments = emailResult?.skippedAttachments || [];
//   if (skippedAttachments.length > 0) {
//     emailAttachmentStatus = skippedAttachments
//       .map((a) => `Skipped: ${a.name} (${a.size})`)
//       .join("; ");
//     console.error(
//       `⚠️  EMAIL ATTACHMENT DROPPED for ${formData.fullName}: ${emailAttachmentStatus}`
//     );
//   }

//   // 3️⃣  Upload to Google Drive
//   console.log("☁️  Uploading to Google Drive…");
//   const safeName = (formData.fullName || "Student")
//     .trim()
//     .replace(/\s+/g, "-")
//     .replace(/[^a-zA-Z0-9-]/g, "");
//   const dateStr = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

//   // Result of the first (merged Conversion PDF) upload. Both uploads land in
//   // the same student folder, so its URL covers both files. Declared outside
//   // the try so the catch can still use it when only the second upload failed.
//   let driveResult = null;

//   try {
//     // Merged PDF — form + all documents (main file)
//     driveResult = await uploadToDrive(
//       mergedPdfPath,
//       `${safeName}-${dateStr}-Conversion.pdf`,
//       formData.fullName
//     );

//     // Docs-only PDF — uploaded documents separately (if exists)
//     if (docsPdfPath && fs.existsSync(docsPdfPath)) {
//       await uploadToDrive(
//         docsPdfPath,
//         `${safeName}-${dateStr}-Documents.pdf`,
//         formData.fullName
//       );
//     }

//     console.log("✅ Drive upload complete");
//     // Falls back to "OK" when folderUrl is absent — i.e. the Apps Script has
//     // not yet been redeployed — so the Sheet never receives "undefined".
//     driveStatus = driveResult?.folderUrl || "OK";
//   } catch (driveErr) {
//     // Drive upload failure is NON-CRITICAL
//     // Job will NOT fail or retry just because of Drive
//     console.warn("⚠️  Drive upload failed (non-critical):", driveErr.message);
//     // If the merged PDF already made it, keep its folder link and note what
//     // failed, so neither piece of information is lost.
//     driveStatus = driveResult?.folderUrl
//       ? `${driveResult.folderUrl} (Documents.pdf upload failed: ${driveErr.message})`
//       : `Failed: ${driveErr.message}`;
//   }

//   // 4️⃣  Update Google Sheet
//   console.log("📊 Updating Google Sheet…");
//   const sheetRow = buildSheetRow(formData, uploadedFiles, {
//     driveStatus,
//     skippedFiles,
//     emailAttachmentStatus,
//   });
//   await appendConversionRow(sheetRow);
//   console.log("✅ Sheet updated");

//   // 5️⃣  Cleanup — runs ONLY after full success
//   const filesToClean = [
//     formPdfPath,
//     docsPdfPath,
//     mergedPdfPath,
//     ...uploadedFiles.map((f) => f.path),
//   ].filter(Boolean);

//   cleanupFiles(filesToClean);
// }

// /* ===============================
//    SHEET ROW BUILDER
// ================================ */
// function buildSheetRow(formData, uploadedFiles, outcomes = {}) {
//   const fileStatus = (name) =>
//     uploadedFiles.some((f) => f.fieldname === name) ? "Attached" : "Not Attached";

//   const getExamDetail = (examKey, field) => {
//     const exam = (formData.dgcaExamDetails || []).find(
//       (e) => e.exam === examKey
//     );
//     return exam?.[field] || "";
//   };

//   let totalDayPIC = 0,
//     totalNightPIC = 0,
//     totalIF = 0,
//     totalNightPICLDG = 0,
//     totalNightPICTO = 0;

//   (formData.sortieRows || []).forEach((row) => {
//     if (row.validity === "OUT OF RECENCY") return;
    
//     const h = parseInt(row.hours) || 0;
//     const m = parseInt(row.minutes) || 0;
//     const t = h + m / 60;
//     if (row.typeOfFlight === "Day PIC") totalDayPIC += t;
//     if (row.typeOfFlight === "Night PIC") {
//       totalNightPIC += t;
//       totalNightPICLDG += parseInt(row.ldg) || 0;
//       totalNightPICTO += parseInt(row.to) || 0;
//     }
//     if (row.typeOfFlight === "IF") totalIF += t;
//   });

//   const fmtTime = (decimal) =>
//     `${Math.floor(decimal)}h ${Math.round((decimal % 1) * 60)}m`;

//   const EXAM_LABELS = {
//     airNavigation:    "Air Navigation",
//     meteorology:      "Meteorology",
//     airRegulations:   "Air Regulations",
//     technicalGeneral: "Technical General",
//     technicalSpecific:"Technical Specific",
//     compositePaper:   "Composite Paper (Meteorology + Navigation)",
//   };

//   const dgcaExamsList =
//     (formData.dgcaExamDetails || []).length > 0
//       ? formData.dgcaExamDetails
//           .map((exam) => {
//             const label = EXAM_LABELS[exam.exam] || exam.exam;
//             const status =
//               exam.validity === "Expired"
//                 ? "❌ EXPIRED"
//                 : exam.validity === "SPL Exam Required"
//                 ? "⚠️ SPL EXAM REQUIRED"
//                 : `✅ Valid until ${exam.validity}`;
//             return `${label}: ${exam.resultDate} – ${status}`;
//           })
//           .join("; ")
//       : "None";

//   const picExp = `${formData.totalPICExperienceHours || 0}:${String(
//     formData.totalPICExperienceMinutes || 0
//   ).padStart(2, "0")}`;
//   const picXC = `${formData.totalPICCrossCountryHours || 0}:${String(
//     formData.totalPICCrossCountryMinutes || 0
//   ).padStart(2, "0")}`;

//   return [
//     /* A  */ new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
//     /* B  */ formData.fullName || "",
//     /* C  */ formData.age || "",
//     /* D  */ formData.gender || "",
//     /* E  */ formData.mobile || "",
//     /* F  */ formData.email || "",
//     /* G  */ fileStatus("passportPhoto"),
//     /* H  */ formData.contractingState || "",
//     /* I  */ formData.licenseValidity || "",
//     /* J  */ formData.licenseEndorsement || "",
//     /* K  */ fileStatus("foreignLicense"),
//     /* L  */ `${formData.totalSEHours || 0}:${String(formData.totalSEMinutes || 0).padStart(2, "00")}`,
//     /* M  */ formData.licenseEndorsement === "SE ME IR"
//       ? `${formData.totalMEHours || 0}:${String(formData.totalMEMinutes || 0).padStart(2, "00")}`
//       : "N/A",
//     /* N  */ formData.totalHours || "",
//     /* O  */ formData.aircraftTypes || "",
//     /* P  */ formData.lastFlightDate || "",
//     /* Q  */ formData.last6MonthsAvailable || "",
//     /* R  */ (formData.sortieRows || []).length,
//     /* S  */ fmtTime(totalDayPIC),
//     /* T  */ fmtTime(totalNightPIC),
//     /* U  */ totalNightPICLDG,
//     /* V  */ totalNightPICTO,
//     /* W  */ fmtTime(totalIF),
//     /* X  */ formData.irCheckGiven || "",
//     /* Y  */ formData.irCheckAircraft || "",
//     /* Z  */ formData.irCheckDate || "",
//     /* AA */ formData.irCheckValidity || "",
//     /* AB */ fileStatus("ca40IR"),
//     /* AC */ formData.signalReception || "",
//     /* AD */ formData.signalReceptionDate || "",
//     /* AE */ formData.signalReceptionValidity || "",
//     /* AF */ fileStatus("signalReceptionTest"),
//     /* AG */ formData.commercialCheckride || "",
//     /* AH */ formData.c172CheckrideDate || "",
//     /* AI */ fileStatus("c172CheckrideStatement"),
//     /* AJ */ formData.c172PICOption || "",
//     /* AK */ fileStatus("c172FlightReview"),
//     /* AL */ picExp,
//     /* AM */ fileStatus("pic100Statement"),
//     /* AN */ fileStatus("crossCountry300Statement"),
//     /* AO */ picXC,
//     /* AP */ fileStatus("picCrossCountryStatement"),
//     /* AQ */ formData.totalInstrumentTime || "",
//     /* AR */ `${formData.instrumentActualHours || 0}:${String(formData.instrumentActualMinutes || 0).padStart(2, "00")}`,
//     /* AS */ `${formData.instrumentSimulatorHours || 0}:${String(formData.instrumentSimulatorMinutes || 0).padStart(2, "00")}`,
//     /* AT */ fileStatus("instrumentTimeStatement"),
//     /* AU */ formData.medicalValidity || "",
//     /* AV */ fileStatus("medicalAssessment"),
//     /* AW */ dgcaExamsList,
//     /* AX */ getExamDetail("airNavigation", "resultDate"),
//     /* AY */ getExamDetail("airNavigation", "validity"),
//     /* AZ */ fileStatus("dgcaExam_airNavigation"),
//     /* BA */ getExamDetail("meteorology", "resultDate"),
//     /* BB */ getExamDetail("meteorology", "validity"),
//     /* BC */ fileStatus("dgcaExam_meteorology"),
//     /* BD */ getExamDetail("airRegulations", "resultDate"),
//     /* BE */ getExamDetail("airRegulations", "validity"),
//     /* BF */ fileStatus("dgcaExam_airRegulations"),
//     /* BG */ getExamDetail("technicalGeneral", "resultDate"),
//     /* BH */ getExamDetail("technicalGeneral", "validity"),
//     /* BI */ fileStatus("dgcaExam_technicalGeneral"),
//     /* BJ */ getExamDetail("technicalSpecific", "resultDate"),
//     /* BK */ getExamDetail("technicalSpecific", "validity"),
//     /* BL */ getExamDetail("technicalSpecific", "aircraft"),
//     /* BM */ fileStatus("dgcaExam_technicalSpecific"),
//     /* BN */ getExamDetail("compositePaper", "resultDate"),
//     /* BO */ getExamDetail("compositePaper", "validity"),
//     /* BP */ fileStatus("dgcaExam_compositePaper"),
//     /* BQ */ fileStatus("rtrCertificate"),
//     /* BR */ formData.rtrValidity || "",
//     /* BS */ fileStatus("frtolCertificate"),
//     /* BT */ formData.policeVerificationDate || "",
//     /* BU */ fileStatus("policeVerification"),
//     /* BV */ fileStatus("marksheet10"),
//     /* BW */ fileStatus("marksheet12"),
//     /* BX */ formData.hasSPL || "",
//     /* BY */ formData.splIssueDate || "",
//     /* BZ */ formData.splValidity || "",
//     /* CA */ fileStatus("splDocument"),
//     /* CB */ formData.nameChangeProcessed || "",
//     /* CC */ fileStatus("nameChangeCertificate"),
//     /* CD */ fileStatus("studentSignature"),
//     /* CE */ fileStatus("finalSignature"),
//     /* CF */ formData.hearAboutUs || "",
//     /* CG */ formData.nationality || "",
//     /* CH */ formData.additionalRemarks || "",

//     /* ── Processing outcomes — APPEND ONLY.
//        This array is positional and maps to the sheet's existing headers;
//        inserting anywhere above shifts every later column and corrupts the
//        sheet against its header row and all historical rows. ── */
//     /* CI */ outcomes.driveStatus || "",
//     /* CJ */ (outcomes.skippedFiles || []).join(", "),
//     /* CK */ outcomes.emailAttachmentStatus || "",
//   ];
// }

// /* ===============================
//    CLEANUP
// ================================ */
// function cleanupFiles(filePaths) {
//   filePaths.forEach((fp) => {
//     if (fp && fs.existsSync(fp)) {
//       try {
//         fs.unlinkSync(fp);
//         console.log(`🗑️  Deleted: ${fp}`);
//       } catch (e) {
//         console.error(`⚠️  Cleanup failed for ${fp}:`, e.message);
//       }
//     }
//   });
// }

// /* ===============================
//    UTILITY
// ================================ */
// const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// function getQueueStatus() {
//   return {
//     queueLength: jobQueue.length,
//     isProcessing,
//     maxQueueSize: MAX_QUEUE_SIZE,
//     jobs: jobQueue.map((j) => ({
//       id: j.id,
//       status: j.status,
//       attempts: j.attempts,
//       createdAt: j.createdAt,
//       studentName: j.data?.formData?.fullName || "Unknown",
//     })),
//   };
// }

// /* ===============================
//    JOB STATUS LOOKUP
//    Resolution order: live jobQueue → finishedJobs → "unknown".
//    External vocabulary: queued | processing | retrying | completed | failed | unknown
// ================================ */
// function getJobStatus(jobId) {
//   const liveJob = jobQueue.find((j) => j.id === jobId);
//   if (liveJob) {
//     const status = liveJob.status === "pending" ? "queued" : liveJob.status;
//     return { status };
//   }

//   const finished = finishedJobs.get(jobId);
//   if (finished) {
//     return finished.status === "failed"
//       ? { status: "failed", error: finished.error }
//       : { status: finished.status };
//   }

//   return { status: "unknown" };
// }

// module.exports = { addJob, getQueueStatus, getJobStatus };









// services/queueService.js  ─  race-condition-free job queue
const generatePDF = require("./pdfGenerator");
const sendAdminEmail = require("./emailService");
const { appendConversionRow } = require("./googleService");
const { uploadToDrive } = require("./driveService");
const fs = require("fs");

/* ===============================
   QUEUE STATE
================================ */
const jobQueue = [];
let isProcessing = false;
const MAX_QUEUE_SIZE = 50;

/* ===============================
   TERMINAL JOB REGISTRY
   jobId → { status, error, finishedAt }
   Written immediately before a job leaves jobQueue (success or permanent
   failure), so its terminal state is observable after it's shifted out.
   Entries expire after ~30 minutes so this map can't grow unbounded.
================================ */
const finishedJobs = new Map();
const FINISHED_JOB_TTL_MS = 30 * 60 * 1000;
const FINISHED_JOB_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

function recordFinishedJob(jobId, status, error) {
  finishedJobs.set(jobId, { status, error: error || null, finishedAt: Date.now() });
}

setInterval(() => {
  const cutoff = Date.now() - FINISHED_JOB_TTL_MS;
  for (const [id, entry] of finishedJobs) {
    if (entry.finishedAt < cutoff) finishedJobs.delete(id);
  }
}, FINISHED_JOB_SWEEP_INTERVAL_MS);

/* ===============================
   PUBLIC: addJob
================================ */
function addJob(jobData) {
  if (jobQueue.length >= MAX_QUEUE_SIZE) {
    throw new Error(
      `Queue full (${MAX_QUEUE_SIZE} jobs). Please try again later.`
    );
  }

  const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  jobQueue.push({
    id: jobId,
    data: jobData,
    status: "pending",
    createdAt: new Date(),
    attempts: 0,
  });

  console.log(`✅ Job added: ${jobId}  (queue length: ${jobQueue.length})`);

  if (!isProcessing) {
    setImmediate(() => processQueue());
  }

  return jobId;
}

/* ===============================
   QUEUE PROCESSOR
================================ */
async function processQueue() {
  if (isProcessing) {
    console.log("⏭️  Queue already running – skipping duplicate call");
    return;
  }

  isProcessing = true;
  console.log("🚀 Queue processor started");

  while (jobQueue.length > 0) {
    const job = jobQueue[0];

    try {
      console.log(`🔄 Processing ${job.id}  (attempt ${job.attempts + 1}/3)`);
      job.status = "processing";
      job.attempts++;

      await processJob(job.data);

      job.status = "completed";
      console.log(`✅ Completed ${job.id}`);
      recordFinishedJob(job.id, "completed", null);
      jobQueue.shift();

    } catch (err) {
      console.error(`❌ Failed ${job.id}:`, err.message);

      if (job.attempts < 3) {
        job.status = "retrying";
        const wait = Math.min(job.attempts * 5000, 30000);
        console.log(
          `🔄 Will retry ${job.id} in ${wait / 1000}s  (${3 - job.attempts} attempts left)`
        );
        jobQueue.push(jobQueue.shift()); // move to end of queue
        await delay(wait);

      } else {
        job.status = "failed";
        job.error = err.message;
        console.error(`💀 Job ${job.id} permanently failed after 3 attempts`);

        // Cleanup uploaded files + any generated PDFs from the last attempt
        // (§5.6/§2.4) to avoid disk leak
        cleanupFiles([
          ...(job.data.uploadedFiles || []).map((f) => f.path),
          ...(job.data.generatedPdfPaths
            ? Object.values(job.data.generatedPdfPaths)
            : []),
        ]);

        recordFinishedJob(job.id, "failed", job.error);
        jobQueue.shift();
      }
    }
  }

  isProcessing = false;
  console.log("🏁 Queue processing completed");
}

/* ===============================
   CORE JOB

   KEY FIX: No try/finally here.
   - On SUCCESS  → all steps complete → cleanup runs at bottom
   - On FAILURE  → error thrown → queue catches it → retry with files still intact
   - On PERMANENT FAILURE (3 attempts) → queue processor cleans uploaded files
================================ */
async function processJob(jobData) {
  const { formData, uploadedFiles } = jobData;

  // §5.6/§2.4: a retried job re-enters processJob and generates a fresh
  // set of PDFs (new Date.now() in the filename each time), so without
  // this, only the *last* attempt's PDFs would ever be known to the
  // permanent-failure handler — every earlier failed attempt's 3 PDFs
  // would leak regardless. Clean up the previous attempt's PDFs before
  // generating this attempt's.
  if (jobData.generatedPdfPaths) {
    cleanupFiles(Object.values(jobData.generatedPdfPaths));
    jobData.generatedPdfPaths = null;
  }

  // 1️⃣  Generate PDF
  console.log("📄 Generating PDF…");
  const pdfResult = await generatePDF(formData, uploadedFiles);

  if (!pdfResult || typeof pdfResult !== "object") {
    throw new Error("PDF generation failed – invalid return value");
  }

  const { formPdfPath, docsPdfPath, mergedPdfPath } = pdfResult;

  // Non-fatal outcomes recorded on the Sheet row so they stop being
  // invisible (§2.11 and the silent-drop cases). None of these fail the job.
  const skippedFiles = pdfResult.skippedFiles || [];
  if (skippedFiles.length > 0) {
    console.error(
      `⚠️  DOCUMENTS MISSING FROM PDF for ${formData.fullName}: ${skippedFiles.join(", ")}`
    );
  }
  let driveStatus = "OK";
  let emailAttachmentStatus = "OK";

  // §5.6/§2.4: hoist onto jobData (survives past this function's local
  // scope) so that if a later step throws, the permanent-failure handler
  // in processQueue can still find and delete these generated PDFs instead
  // of leaking them.
  jobData.generatedPdfPaths = { formPdfPath, docsPdfPath, mergedPdfPath };

  if (!formPdfPath || !fs.existsSync(formPdfPath)) {
    throw new Error("PDF generation failed – form PDF file not found");
  }
  if (!mergedPdfPath || !fs.existsSync(mergedPdfPath)) {
    throw new Error("PDF generation failed – merged PDF file not found");
  }

  console.log(`✅ Form PDF   : ${formPdfPath}`);
  console.log(`✅ Merged PDF : ${mergedPdfPath}`);

  // 2️⃣  Send emails
  console.log("📧 Sending emails…");
  const emailResult = await sendAdminEmail({
    formData,
    pdfPath: pdfResult,
    uploadedFiles: [],
  });
  console.log("✅ Emails sent");

  const skippedAttachments = emailResult?.skippedAttachments || [];
  if (skippedAttachments.length > 0) {
    emailAttachmentStatus = skippedAttachments
      .map((a) => `Skipped: ${a.name} (${a.size})`)
      .join("; ");
    console.error(
      `⚠️  EMAIL ATTACHMENT DROPPED for ${formData.fullName}: ${emailAttachmentStatus}`
    );
  }

  // 3️⃣  Upload to Google Drive
  console.log("☁️  Uploading to Google Drive…");
  const safeName = (formData.fullName || "Student")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "");
  const dateStr = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  // Result of the first (merged Conversion PDF) upload. Both uploads land in
  // the same student folder, so its URL covers both files. Declared outside
  // the try so the catch can still use it when only the second upload failed.
  let driveResult = null;

  try {
    // Merged PDF — form + all documents (main file)
    driveResult = await uploadToDrive(
      mergedPdfPath,
      `${safeName}-${dateStr}-Conversion.pdf`,
      formData.fullName
    );

    // Docs-only PDF — uploaded documents separately (if exists)
    if (docsPdfPath && fs.existsSync(docsPdfPath)) {
      await uploadToDrive(
        docsPdfPath,
        `${safeName}-${dateStr}-Documents.pdf`,
        formData.fullName
      );
    }

    console.log("✅ Drive upload complete");
    // Falls back to "OK" when folderUrl is absent — i.e. the Apps Script has
    // not yet been redeployed — so the Sheet never receives "undefined".
    driveStatus = driveResult?.folderUrl || "OK";
  } catch (driveErr) {
    // Drive upload failure is NON-CRITICAL
    // Job will NOT fail or retry just because of Drive
    console.warn("⚠️  Drive upload failed (non-critical):", driveErr.message);
    // If the merged PDF already made it, keep its folder link and note what
    // failed, so neither piece of information is lost.
    driveStatus = driveResult?.folderUrl
      ? `${driveResult.folderUrl} (Documents.pdf upload failed: ${driveErr.message})`
      : `Failed: ${driveErr.message}`;
  }

  // 4️⃣  Update Google Sheet
  console.log("📊 Updating Google Sheet…");
  const sheetRow = buildSheetRow(formData, uploadedFiles, {
    driveStatus,
    skippedFiles,
    emailAttachmentStatus,
  });
  await appendConversionRow(sheetRow);
  console.log("✅ Sheet updated");

  // 5️⃣  Cleanup — runs ONLY after full success
  const filesToClean = [
    formPdfPath,
    docsPdfPath,
    mergedPdfPath,
    ...uploadedFiles.map((f) => f.path),
  ].filter(Boolean);

  cleanupFiles(filesToClean);
}

/* ===============================
   SHEET ROW BUILDER

   Positional array — matches the Sheet's 89-column header exactly:
   Timestamp, Full Name, Age, Gender, Nationality, Mobile Number, Email ID,
   Passport Photo, ... How Did You Hear About Us, Additional Remarks,
   Drive Upload, Documents Skipped, Email Attachments.
================================ */
function buildSheetRow(formData, uploadedFiles, outcomes = {}) {
  const fileStatus = (name) =>
    uploadedFiles.some((f) => f.fieldname === name) ? "Attached" : "Not Attached";

  const getExamDetail = (examKey, field) => {
    const exam = (formData.dgcaExamDetails || []).find(
      (e) => e.exam === examKey
    );
    return exam?.[field] || "";
  };

  let totalDayPIC = 0,
    totalNightPIC = 0,
    totalIF = 0,
    totalNightPICLDG = 0,
    totalNightPICTO = 0;

  (formData.sortieRows || []).forEach((row) => {
    if (row.validity === "OUT OF RECENCY") return;

    const h = parseInt(row.hours) || 0;
    const m = parseInt(row.minutes) || 0;
    const t = h + m / 60;
    if (row.typeOfFlight === "Day PIC") totalDayPIC += t;
    if (row.typeOfFlight === "Night PIC") {
      totalNightPIC += t;
      totalNightPICLDG += parseInt(row.ldg) || 0;
      totalNightPICTO += parseInt(row.to) || 0;
    }
    if (row.typeOfFlight === "IF") totalIF += t;
  });

  const fmtTime = (decimal) =>
    `${Math.floor(decimal)}h ${Math.round((decimal % 1) * 60)}m`;

  const EXAM_LABELS = {
    airNavigation:    "Air Navigation",
    meteorology:      "Meteorology",
    airRegulations:   "Air Regulations",
    technicalGeneral: "Technical General",
    technicalSpecific:"Technical Specific",
    compositePaper:   "Composite Paper (Meteorology + Navigation)",
  };

  const dgcaExamsList =
    (formData.dgcaExamDetails || []).length > 0
      ? formData.dgcaExamDetails
          .map((exam) => {
            const label = EXAM_LABELS[exam.exam] || exam.exam;
            const status =
              exam.validity === "Expired"
                ? "❌ EXPIRED"
                : exam.validity === "SPL Exam Required"
                ? "⚠️ SPL EXAM REQUIRED"
                : `✅ Valid until ${exam.validity}`;
            return `${label}: ${exam.resultDate} – ${status}`;
          })
          .join("; ")
      : "None";

  const picExp = `${formData.totalPICExperienceHours || 0}:${String(
    formData.totalPICExperienceMinutes || 0
  ).padStart(2, "0")}`;
  const picXC = `${formData.totalPICCrossCountryHours || 0}:${String(
    formData.totalPICCrossCountryMinutes || 0
  ).padStart(2, "0")}`;

  return [
    /* A  */ new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
    /* B  */ formData.fullName || "",
    /* C  */ formData.age || "",
    /* D  */ formData.gender || "",
    /* E  */ formData.nationality || "",
    /* F  */ formData.mobile || "",
    /* G  */ formData.email || "",
    /* H  */ fileStatus("passportPhoto"),
    /* I  */ formData.contractingState || "",
    /* J  */ formData.licenseValidity || "",
    /* K  */ formData.licenseEndorsement || "",
    /* L  */ fileStatus("foreignLicense"),
    /* M  */ `${formData.totalSEHours || 0}:${String(formData.totalSEMinutes || 0).padStart(2, "00")}`,
    /* N  */ formData.licenseEndorsement === "SE ME IR"
      ? `${formData.totalMEHours || 0}:${String(formData.totalMEMinutes || 0).padStart(2, "00")}`
      : "N/A",
    /* O  */ formData.totalHours || "",
    /* P  */ formData.aircraftTypes || "",
    /* Q  */ formData.lastFlightDate || "",
    /* R  */ formData.last6MonthsAvailable || "",
    /* S  */ (formData.sortieRows || []).length,
    /* T  */ fmtTime(totalDayPIC),
    /* U  */ fmtTime(totalNightPIC),
    /* V  */ totalNightPICLDG,
    /* W  */ totalNightPICTO,
    /* X  */ fmtTime(totalIF),
    /* Y  */ formData.irCheckGiven || "",
    /* Z  */ formData.irCheckAircraft || "",
    /* AA */ formData.irCheckDate || "",
    /* AB */ formData.irCheckValidity || "",
    /* AC */ fileStatus("ca40IR"),
    /* AD */ formData.signalReception || "",
    /* AE */ formData.signalReceptionDate || "",
    /* AF */ formData.signalReceptionValidity || "",
    /* AG */ fileStatus("signalReceptionTest"),
    /* AH */ formData.commercialCheckride || "",
    /* AI */ formData.c172CheckrideDate || "",
    /* AJ */ fileStatus("c172CheckrideStatement"),
    /* AK */ formData.c172PICOption || "",
    /* AL */ fileStatus("c172FlightReview"),
    /* AM */ picExp,
    /* AN */ fileStatus("pic100Statement"),
    /* AO */ fileStatus("crossCountry300Statement"),
    /* AP */ picXC,
    /* AQ */ fileStatus("picCrossCountryStatement"),
    /* AR */ formData.totalInstrumentTime || "",
    /* AS */ `${formData.instrumentActualHours || 0}:${String(formData.instrumentActualMinutes || 0).padStart(2, "00")}`,
    /* AT */ `${formData.instrumentSimulatorHours || 0}:${String(formData.instrumentSimulatorMinutes || 0).padStart(2, "00")}`,
    /* AU */ fileStatus("instrumentTimeStatement"),
    /* AV */ formData.medicalValidity || "",
    /* AW */ fileStatus("medicalAssessment"),
    /* AX */ dgcaExamsList,
    /* AY */ getExamDetail("airNavigation", "resultDate"),
    /* AZ */ getExamDetail("airNavigation", "validity"),
    /* BA */ fileStatus("dgcaExam_airNavigation"),
    /* BB */ getExamDetail("meteorology", "resultDate"),
    /* BC */ getExamDetail("meteorology", "validity"),
    /* BD */ fileStatus("dgcaExam_meteorology"),
    /* BE */ getExamDetail("airRegulations", "resultDate"),
    /* BF */ getExamDetail("airRegulations", "validity"),
    /* BG */ fileStatus("dgcaExam_airRegulations"),
    /* BH */ getExamDetail("technicalGeneral", "resultDate"),
    /* BI */ getExamDetail("technicalGeneral", "validity"),
    /* BJ */ fileStatus("dgcaExam_technicalGeneral"),
    /* BK */ getExamDetail("technicalSpecific", "resultDate"),
    /* BL */ getExamDetail("technicalSpecific", "validity"),
    /* BM */ getExamDetail("technicalSpecific", "aircraft"),
    /* BN */ fileStatus("dgcaExam_technicalSpecific"),
    /* BO */ getExamDetail("compositePaper", "resultDate"),
    /* BP */ getExamDetail("compositePaper", "validity"),
    /* BQ */ fileStatus("dgcaExam_compositePaper"),
    /* BR */ fileStatus("rtrCertificate"),
    /* BS */ formData.rtrValidity || "",
    /* BT */ fileStatus("frtolCertificate"),
    /* BU */ formData.policeVerificationDate || "",
    /* BV */ fileStatus("policeVerification"),
    /* BW */ fileStatus("marksheet10"),
    /* BX */ fileStatus("marksheet12"),
    /* BY */ formData.hasSPL || "",
    /* BZ */ formData.splIssueDate || "",
    /* CA */ formData.splValidity || "",
    /* CB */ fileStatus("splDocument"),
    /* CC */ formData.nameChangeProcessed || "",
    /* CD */ fileStatus("nameChangeCertificate"),
    /* CE */ fileStatus("studentSignature"),
    /* CF */ fileStatus("finalSignature"),
    /* CG */ formData.hearAboutUs || "",
    /* CH */ formData.additionalRemarks || "",

    /* ── Processing outcomes — APPEND ONLY.
       This array is positional and maps to the sheet's existing headers;
       inserting anywhere above shifts every later column and corrupts the
       sheet against its header row and all historical rows. ── */
    /* CI */ outcomes.driveStatus || "",
    /* CJ */ (outcomes.skippedFiles || []).join(", "),
    /* CK */ outcomes.emailAttachmentStatus || "",
  ];
}

/* ===============================
   CLEANUP
================================ */
function cleanupFiles(filePaths) {
  filePaths.forEach((fp) => {
    if (fp && fs.existsSync(fp)) {
      try {
        fs.unlinkSync(fp);
        console.log(`🗑️  Deleted: ${fp}`);
      } catch (e) {
        console.error(`⚠️  Cleanup failed for ${fp}:`, e.message);
      }
    }
  });
}

/* ===============================
   UTILITY
================================ */
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function getQueueStatus() {
  return {
    queueLength: jobQueue.length,
    isProcessing,
    maxQueueSize: MAX_QUEUE_SIZE,
    jobs: jobQueue.map((j) => ({
      id: j.id,
      status: j.status,
      attempts: j.attempts,
      createdAt: j.createdAt,
      studentName: j.data?.formData?.fullName || "Unknown",
    })),
  };
}

/* ===============================
   JOB STATUS LOOKUP
   Resolution order: live jobQueue → finishedJobs → "unknown".
   External vocabulary: queued | processing | retrying | completed | failed | unknown
================================ */
function getJobStatus(jobId) {
  const liveJob = jobQueue.find((j) => j.id === jobId);
  if (liveJob) {
    const status = liveJob.status === "pending" ? "queued" : liveJob.status;
    return { status };
  }

  const finished = finishedJobs.get(jobId);
  if (finished) {
    return finished.status === "failed"
      ? { status: "failed", error: finished.error }
      : { status: finished.status };
  }

  return { status: "unknown" };
}

module.exports = { addJob, getQueueStatus, getJobStatus };