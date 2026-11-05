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
      job.data.jobId = job.id;
      job.data.attemptsSeen = job.attempts;

      await processJob(job.data);

      job.status = "completed";
      console.log(`✅ Completed ${job.id}`);
      recordFinishedJob(job.id, "completed", null);
      jobQueue.shift();

    } catch (err) {
      console.error(`❌ Failed ${job.id}:`, err.message);

      // A deterministic 4xx cannot be fixed by trying again. Retrying one
      // produced nine identical doomed Brevo calls on 4 Nov 2026; errors
      // flagged nonRetryable now skip straight to permanent failure.
      const giveUpNow = err.nonRetryable === true;
      if (giveUpNow) {
        console.error(
          `⛔ ${job.id}: error is non-retryable – skipping the remaining attempts`
        );
      }

      if (job.attempts < 3 && !giveUpNow) {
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
        console.error(`💀 Job ${job.id} permanently failed after ${job.attempts} attempt(s)`);

        // Generated PDFs are always safe to delete: Drive holds its own copy
        // when that upload succeeded, and they are rebuilt from the uploads
        // on any resubmit (§5.6/§2.4).
        cleanupFiles(job.data.generatedPdfPaths || []);

        /* ── The student's uploaded files are the ONLY copy of their
           application when nothing was persisted. Deleting them here is
           what turned a Brevo 400 into a lost application on 4 Nov 2026:
           the student's resubmit two minutes later got HTTP 410 for all 20
           fields, because every fileId had just been unlinked.

           Keep them unless the application reached Drive or the Sheet. The
           hourly orphan sweep in server.js reclaims them after 6 hours, so
           this cannot leak disk. ── */
        const uploadPaths = (job.data.uploadedFiles || []).map((f) => f.path);

        if (job.data.persisted) {
          console.log(
            `🧹 ${job.id} was persisted (Drive and/or Sheet) – cleaning ${uploadPaths.length} upload(s)`
          );
          cleanupFiles(uploadPaths);
        } else {
          console.error(
            `🚨 ${job.id} was NOT persisted to Drive or the Sheet. ` +
              `KEEPING ${uploadPaths.length} uploaded file(s) so the student can resubmit ` +
              `without hitting HTTP 410. Student: ` +
              `${job.data.formData?.fullName || "unknown"} <${job.data.formData?.email || "?"}>. ` +
              `Files expire with the 6-hour orphan sweep.`
          );
        }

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

   STEP ORDER — reordered after the 4 Nov 2026 incident:
     1. Generate PDFs            CRITICAL
     2. Upload to Drive          non-critical, but FIRST durable copy
     3. Send emails              NON-CRITICAL — cannot fail the job
     4. Append the Sheet row     CRITICAL — carries every outcome
     5. Cleanup                  only after full success

   Email used to be step 2 and critical, so a Brevo 400 rejected the job
   before Drive or the Sheet had ever run and the permanent-failure handler
   then deleted the student's uploads. The least important consumer of the
   data gated both durable sinks. Drive now goes first and email cannot
   throw; its outcome is recorded in Sheet column CK instead.

   Steps 2 and 3 are idempotent across retries: each completed step is
   recorded on jobData, which survives between attempts, so a Sheet failure
   on attempt 1 never re-sends an email or re-uploads to Drive on attempt 2.

   No try/finally here.
   - On SUCCESS           → all steps complete → cleanup runs at bottom
   - On FAILURE           → error thrown → queue catches it → retry with files intact
   - On PERMANENT FAILURE → see processQueue: uploads are kept unless persisted
================================ */
async function processJob(jobData) {
  const { formData, uploadedFiles } = jobData;

  /* ── Idempotency ledger. Lives on jobData so it survives between
     attempts of the same job. A step is marked done only on success, so a
     step that failed is retried while one that succeeded never repeats. ── */
  jobData.steps = jobData.steps || {
    driveMergedDone: false,
    driveDocsDone: false,
    adminEmailDone: false,
    studentEmailDone: false,
    sheetDone: false,
  };

  /* ── Outcomes accumulate across attempts: a Drive link earned on attempt
     1 must still reach the Sheet if the row is only written on attempt 2. ── */
  jobData.outcomes = jobData.outcomes || {
    driveStatus: "OK",
    skippedFiles: [],
    emailAttachmentStatus: "OK",
  };

  // Cumulative Brevo quota usage for this job, across attempts.
  jobData.brevoAttempts = jobData.brevoAttempts || 0;
  jobData.brevoSent = jobData.brevoSent || 0;

  // §5.6/§2.4: a retried job re-enters processJob and generates a fresh
  // set of PDFs (new Date.now() in the filename each time), so without
  // this, only the *last* attempt's PDFs would ever be known to the
  // permanent-failure handler — every earlier failed attempt's PDFs
  // would leak regardless. Clean up the previous attempt's PDFs before
  // generating this attempt's.
  if (jobData.generatedPdfPaths) {
    cleanupFiles(jobData.generatedPdfPaths);
    jobData.generatedPdfPaths = null;
  }

  // 1️⃣  Generate PDF — CRITICAL
  console.log("📄 Generating PDF…");
  const pdfResult = await generatePDF(formData, uploadedFiles);

  if (!pdfResult || typeof pdfResult !== "object") {
    throw new Error("PDF generation failed – invalid return value");
  }

  const { formPdfPath, docsPdfPath, mergedPdfPath } = pdfResult;
  const docsParts = pdfResult.docsParts || [];

  // Non-fatal outcomes recorded on the Sheet row so they stop being
  // invisible (§2.11 and the silent-drop cases). None of these fail the job.
  const skippedFiles = pdfResult.skippedFiles || [];
  if (skippedFiles.length > 0) {
    console.error(
      `⚠️  DOCUMENTS MISSING FROM PDF for ${formData.fullName}: ${skippedFiles.join(", ")}`
    );
  }
  jobData.outcomes.skippedFiles = skippedFiles;

  // §5.6/§2.4: hoist onto jobData (survives past this function's local
  // scope) so that if a later step throws, the permanent-failure handler
  // in processQueue can still find and delete these generated PDFs instead
  // of leaking them. A flat array now — the doc parts vary in number.
  jobData.generatedPdfPaths = [
    formPdfPath,
    docsPdfPath,
    mergedPdfPath,
    ...docsParts.map((p) => p.path),
  ].filter(Boolean);

  if (!formPdfPath || !fs.existsSync(formPdfPath)) {
    throw new Error("PDF generation failed – form PDF file not found");
  }
  if (!mergedPdfPath || !fs.existsSync(mergedPdfPath)) {
    throw new Error("PDF generation failed – merged PDF file not found");
  }

  console.log(`✅ Form PDF   : ${formPdfPath}`);
  console.log(`✅ Merged PDF : ${mergedPdfPath}`);
  if (docsParts.length > 0) {
    console.log(`✅ Docs parts : ${docsParts.length} part(s) for email`);
  }

  const safeName = (formData.fullName || "Student")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "");
  const dateStr = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  /* ══════════════════════════════════════════════════════════════
     2️⃣  Upload to Google Drive — the first durable copy.

     Still non-critical (a Drive outage must not lose an application
     either), but it now runs BEFORE email, so the documents are
     persisted somewhere before anything that can fail is attempted.
     Each of the two uploads is tracked separately so a retry cannot
     create a duplicate of the one that already succeeded.
  ══════════════════════════════════════════════════════════════ */
  console.log("☁️  Uploading to Google Drive…");

  // Both uploads land in the same student folder, so one URL covers both.
  let driveFolderUrl = jobData.driveFolderUrl || null;

  try {
    if (jobData.steps.driveMergedDone) {
      console.log("   ⏭️  Conversion.pdf already uploaded on an earlier attempt");
    } else {
      const driveResult = await uploadToDrive(
        mergedPdfPath,
        `${safeName}-${dateStr}-Conversion.pdf`,
        formData.fullName
      );
      jobData.steps.driveMergedDone = true;
      // Absent until the Apps Script is redeployed as a new version, so the
      // Sheet never receives "undefined".
      driveFolderUrl = driveResult?.folderUrl || driveFolderUrl;
      jobData.driveFolderUrl = driveFolderUrl;
      // The application now exists outside this process.
      jobData.persisted = true;
    }

    if (jobData.steps.driveDocsDone) {
      console.log("   ⏭️  Documents.pdf already uploaded on an earlier attempt");
    } else if (docsPdfPath && fs.existsSync(docsPdfPath)) {
      await uploadToDrive(
        docsPdfPath,
        `${safeName}-${dateStr}-Documents.pdf`,
        formData.fullName
      );
      jobData.steps.driveDocsDone = true;
    } else {
      // Nothing to upload — treat as done so a retry does not look for it.
      jobData.steps.driveDocsDone = true;
    }

    console.log("✅ Drive upload complete");
    jobData.outcomes.driveStatus = driveFolderUrl || "OK";
  } catch (driveErr) {
    // Drive upload failure is NON-CRITICAL.
    // The job will NOT fail or retry just because of Drive.
    console.warn("⚠️  Drive upload failed (non-critical):", driveErr.message);
    // If the merged PDF already made it, keep its folder link and note what
    // failed, so neither piece of information is lost.
    jobData.outcomes.driveStatus = driveFolderUrl
      ? `${driveFolderUrl} (Documents.pdf upload failed: ${driveErr.message})`
      : `Failed: ${driveErr.message}`;
  }

  /* ══════════════════════════════════════════════════════════════
     3️⃣  Send emails — NON-CRITICAL.

     sendAdminEmail no longer throws; it returns per-recipient outcomes.
     The try/catch is belt-and-braces: an unexpected throw from anywhere
     in the email path must not be able to lose an application again.
  ══════════════════════════════════════════════════════════════ */
  console.log("📧 Sending emails…");

  let emailResult = null;
  try {
    emailResult = await sendAdminEmail({
      formData,
      pdfPath: pdfResult,
      uploadedFiles: [],
      driveFolderUrl,
      sendAdmin: !jobData.steps.adminEmailDone,
      sendStudent: !jobData.steps.studentEmailDone,
    });
  } catch (emailErr) {
    console.error(
      `🚨 Email step threw unexpectedly (non-critical, job continues):`,
      emailErr.message
    );
    emailResult = {
      adminStatus: `FAILED: ${emailErr.message}`,
      studentStatus: `FAILED: ${emailErr.message}`,
      adminSent: false,
      studentSent: false,
      skippedAttachments: [],
      brevoAttempts: 0,
      brevoSent: 0,
    };
  }

  if (emailResult.adminSent) jobData.steps.adminEmailDone = true;
  if (emailResult.studentSent) jobData.steps.studentEmailDone = true;

  jobData.brevoAttempts += emailResult.brevoAttempts || 0;
  jobData.brevoSent += emailResult.brevoSent || 0;
  console.log(
    `📧 Brevo usage for ${jobData.jobId || "job"}: ` +
      `${jobData.brevoSent} email(s) accepted / ${jobData.brevoAttempts} API call(s) ` +
      `across ${jobData.attemptsSeen || 1} attempt(s)`
  );

  /* ── Build Sheet column CK: the email outcome, not just dropped
     attachments. CK is reused rather than a new CL being added, so the
     live Sheet's header row needs no manual edit and the row stays 89
     values wide.

     The per-recipient status is remembered on jobData, because a recipient
     skipped as already-sent reports a placeholder this attempt — without
     this, a retry would overwrite a real "Sent in 2 parts" earned on
     attempt 1. ── */
  jobData.emailStatus = jobData.emailStatus || { admin: "OK", student: "OK" };
  if (!emailResult.adminSkipped) {
    jobData.emailStatus.admin = emailResult.adminStatus;
  }
  if (!emailResult.studentSkipped) {
    jobData.emailStatus.student = emailResult.studentStatus;
  }

  const ckParts = [];
  if (jobData.emailStatus.admin !== "OK") {
    ckParts.push(`Admin: ${jobData.emailStatus.admin}`);
  }
  if (jobData.emailStatus.student !== "OK") {
    ckParts.push(`Student: ${jobData.emailStatus.student}`);
  }
  const skippedAttachments = emailResult.skippedAttachments || [];
  if (skippedAttachments.length > 0) {
    ckParts.push(
      skippedAttachments.map((a) => `Skipped: ${a.name} (${a.size})`).join("; ")
    );
    console.error(
      `⚠️  EMAIL ATTACHMENT DROPPED for ${formData.fullName}: ` +
        skippedAttachments.map((a) => `${a.name} (${a.size})`).join("; ")
    );
  }
  jobData.outcomes.emailAttachmentStatus =
    ckParts.length > 0 ? ckParts.join(" | ") : "OK";

  if (!emailResult.adminSent) {
    console.error(
      `🚨 ADMIN EMAIL NOT DELIVERED for ${formData.fullName}. ` +
        `The application IS persisted (Drive: ${jobData.outcomes.driveStatus}). ` +
        `Recorded in Sheet column CK.`
    );
  } else {
    console.log("✅ Emails step complete");
  }

  // 4️⃣  Update Google Sheet — CRITICAL. Nothing between here and step 3
  //     can throw, so the row is written whatever email did.
  console.log("📊 Updating Google Sheet…");
  const sheetRow = buildSheetRow(formData, uploadedFiles, jobData.outcomes);
  await appendConversionRow(sheetRow);
  jobData.steps.sheetDone = true;
  jobData.persisted = true;
  console.log("✅ Sheet updated");

  // 5️⃣  Cleanup — runs ONLY after full success
  const filesToClean = [
    ...jobData.generatedPdfPaths,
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
    //        CK now carries the whole EMAIL OUTCOME, not just dropped
    //        attachments: "OK" · "Admin: Sent in 2 parts" ·
    //        "Admin: FAILED: 400 {…}" · "Skipped: <file> (<size>)", joined
    //        by " | ". Reusing CK keeps the row at 89 values, so the live
    //        Sheet's header row needs no manual edit.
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