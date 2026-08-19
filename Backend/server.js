// require("dotenv").config();
// const express = require("express");
// const cors = require("cors");
// const multer = require("multer");
// const path = require("path");
// const fs = require("fs");
// const axios = require("axios");

// // Services
// const { addJob, getQueueStatus } = require("./services/queueService");

// const app = express();
// app.use(cors());
// app.use(express.json());
// app.use(express.urlencoded({ extended: true }));

// /* ===============================
//    UPLOAD SETUP
// ================================ */
// const uploadDir = path.join(__dirname, "uploads");
// if (!fs.existsSync(uploadDir)) {
//   fs.mkdirSync(uploadDir, { recursive: true });
// }

// const storage = multer.diskStorage({
//   destination: uploadDir,
//   filename: (req, file, cb) => {
//     const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "");
//     cb(null, `${Date.now()}-${safeName}`);
//   },
// });

// const upload = multer({
//   storage,
//   limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
// });

// /* Fields coming from frontend - CORRECTED */
// const fields = [
//   { name: "passportPhoto", maxCount: 1 },
//   { name: "foreignLicense", maxCount: 1 },
//   { name: "ca40IR", maxCount: 1 },
//   { name: "signalReceptionTest", maxCount: 1 },
//   { name: "c172CheckrideStatement", maxCount: 1 },
//   { name: "c172FlightReview", maxCount: 1 },
//   { name: "pic100Statement", maxCount: 1 },
//   { name: "crossCountry300Statement", maxCount: 1 },
//   { name: "picCrossCountryStatement", maxCount: 1 },
//   { name: "instrumentTimeStatement", maxCount: 1 },
//   { name: "medicalAssessment", maxCount: 1 },
//   { name: "rtrCertificate", maxCount: 1 }, // ✅ FIXED: was "rtr"
//   { name: "frtolCertificate", maxCount: 1 }, // ✅ FIXED: was "frtol"
//   { name: "policeVerification", maxCount: 1 },
//   { name: "marksheet10", maxCount: 1 },
//   { name: "marksheet12", maxCount: 1 },
//   { name: "nameChangeCertificate", maxCount: 1 },
//   { name: "studentSignature", maxCount: 1 },
//   { name: "finalSignature", maxCount: 1 },
// ];

// // Dynamic DGCA exam fields
// for (let i = 0; i < 10; i++) {
//   fields.push({ name: `dgcaExam_airNavigation`, maxCount: 1 });
//   fields.push({ name: `dgcaExam_meteorology`, maxCount: 1 });
//   fields.push({ name: `dgcaExam_airRegulations`, maxCount: 1 });
//   fields.push({ name: `dgcaExam_technicalGeneral`, maxCount: 1 });
//   fields.push({ name: `dgcaExam_technicalSpecific`, maxCount: 1 });
//   fields.push({ name: `dgcaExam_compositePaper`, maxCount: 1 });
// }

// /* ===============================
//    RECAPTCHA VERIFICATION FUNCTION
// ================================ */
// async function verifyRecaptcha(token) {
//   try {
//     const secretKey = process.env.RECAPTCHA_SECRET_KEY;

//     if (!secretKey) {
//       console.error("❌ RECAPTCHA_SECRET_KEY not found in environment variables");
//       return false;
//     }

//     const response = await axios.post(
//       "https://www.google.com/recaptcha/api/siteverify",
//       null,
//       {
//         params: {
//           secret: secretKey,
//           response: token,
//         },
//       }
//     );

//     console.log("🔐 reCAPTCHA verification response:", response.data);

//     return response.data.success;
//   } catch (error) {
//     console.error("❌ reCAPTCHA verification error:", error.message);
//     return false;
//   }
// }

// /* ===============================
//    SUBMIT ENDPOINT
// ================================ */
// app.post("/api/submit-conversion", upload.fields(fields), async (req, res) => {
//   try {
//     console.log("📥 Received conversion form submission");

//     // Extract reCAPTCHA token
//     const recaptchaToken = req.body.recaptchaToken;

//     if (!recaptchaToken) {
//       console.warn("⚠️ No reCAPTCHA token provided");
//       return res.status(400).json({ 
//         error: "reCAPTCHA verification required. Please complete the captcha." 
//       });
//     }

//     // Verify reCAPTCHA
//     console.log("🔐 Verifying reCAPTCHA...");
//     const isValidRecaptcha = await verifyRecaptcha(recaptchaToken);

//     if (!isValidRecaptcha) {
//       console.warn("⚠️ reCAPTCHA verification failed");
//       return res.status(400).json({ 
//         error: "reCAPTCHA verification failed. Please try again." 
//       });
//     }

//     console.log("✅ reCAPTCHA verification successful");

//     // Process form data
//     const formData = {
//       ...req.body,
//       submittedAt: new Date().toISOString(),
//     };

//     // Remove recaptchaToken from formData before processing
//     delete formData.recaptchaToken;

//     // Parse JSON fields
//     if (formData.dgcaExams && typeof formData.dgcaExams === 'string') {
//       formData.dgcaExams = JSON.parse(formData.dgcaExams);
//     }

//     if (formData.sortieRows && typeof formData.sortieRows === 'string') {
//       formData.sortieRows = JSON.parse(formData.sortieRows);
//     }

//     if (formData.dgcaExamDetails && typeof formData.dgcaExamDetails === 'string') {
//       formData.dgcaExamDetails = JSON.parse(formData.dgcaExamDetails);
//     }

//     if (!formData.fullName) {
//       return res.status(400).json({ error: "Full name required" });
//     }

//     // Collect uploaded files
//     const uploadedFiles = Object.values(req.files || {}).flat();

//     console.log("📝 Form data received:", {
//       fullName: formData.fullName,
//       email: formData.email,
//       contractingState: formData.contractingState,
//       filesCount: uploadedFiles.length,
//       sortieRowsCount: formData.sortieRows?.length || 0,
//       dgcaExamsCount: formData.dgcaExamDetails?.length || 0
//     });

//     // ✅ ENHANCED: Comprehensive required files validation
//     let requiredFiles = [
//       'passportPhoto',
//       'foreignLicense',
//       'studentSignature',
//       'finalSignature',
//       'pic100Statement',
//       'crossCountry300Statement',
//       'picCrossCountryStatement',
//       'instrumentTimeStatement',
//       'medicalAssessment',
//       'rtrCertificate', // ✅ FIXED
//       'frtolCertificate', // ✅ FIXED
//       'policeVerification',
//       'marksheet10',
//       'marksheet12'
//     ];

//     // Check conditional required files
//     if (formData.last6MonthsAvailable === "Yes") {
//       requiredFiles.push('ca40IR');
//       if (formData.signalReception === "Yes") {
//         requiredFiles.push('signalReceptionTest');
//       }
//     }

//     if (formData.commercialCheckride === "C172") {
//       requiredFiles.push('c172CheckrideStatement');
//     } else if (formData.c172PICOption === "flightReview") {
//       requiredFiles.push('c172FlightReview');
//     }

//     if (formData.nameChangeProcessed === "Yes") {
//       requiredFiles.push('nameChangeCertificate');
//     }

//     // Add DGCA exam file requirements
//     if (formData.dgcaExamDetails && formData.dgcaExamDetails.length > 0) {
//       formData.dgcaExamDetails.forEach(exam => {
//         requiredFiles.push(`dgcaExam_${exam.exam}`);
//       });
//     }

//     const missingFiles = requiredFiles.filter(field => 
//       !uploadedFiles.some(f => f.fieldname === field)
//     );

//     if (missingFiles.length > 0) {
//       console.warn("⚠️ Missing required files:", missingFiles);
//       return res.status(400).json({ 
//         error: `Please upload all required files: ${missingFiles.join(', ')}` 
//       });
//     }

//     // Add job to queue (non-blocking)
//     const jobId = addJob({
//       formData,
//       uploadedFiles,
//       uploadDir,
//     });

//     console.log("✅ Job added to queue:", jobId);

//     // INSTANT RESPONSE
//     res.json({
//       success: true,
//       message: "Form submitted successfully! Processing in background.",
//       jobId: jobId,
//       info: "You will receive a confirmation email shortly.",
//     });

//   } catch (err) {
//     console.error("❌ ERROR:", err);
//     res.status(500).json({ error: err.message });
//   }
// });

// app.get("/", (req, res) => {
//   res.send("Conversion & Recency Backend started successfully 🚀");
// });

// /* ===============================
//    QUEUE STATUS ENDPOINT
// ================================ */
// app.get("/api/queue-status", (req, res) => {
//   res.json(getQueueStatus());
// });

// /* ===============================
//    HEALTH CHECK
// ================================ */
// app.get("/health", (req, res) => {
//   res.json({ 
//     status: "OK",
//     timestamp: new Date().toISOString()
//   });
// });

// /* ===============================
//    START SERVER
// ================================ */
// const PORT = process.env.PORT || 5000;
// app.listen(PORT, () => {
//   console.log(`✅ Server running at http://localhost:${PORT}`);
//   console.log(`📁 Upload directory: ${uploadDir}`);
//   console.log(`🔐 reCAPTCHA enabled: ${process.env.RECAPTCHA_SECRET_KEY ? 'YES' : 'NO'}`);
// });























require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const axios = require("axios");

// Services
const { addJob, getQueueStatus, getJobStatus } = require("./services/queueService");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

/* ===============================
   UPLOAD SETUP
================================ */
// §2.5 / §4.1: read from UPLOAD_DIR (a mounted Render persistent disk in
// production) so uploaded files and generated PDFs land on the same
// filesystem. Falls back to the local Backend/uploads dir when unset.
const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "");
    cb(null, `${Date.now()}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
});

/* ===============================
   PER-FILE UPLOAD SETUP (Phase 1)
   Separate multer instance for POST /api/upload-file — adds a random
   suffix to the filename (§2.16) since these uploads are independent,
   concurrent requests rather than one multipart submission. Does not
   touch the `storage`/`upload` instance above, which /api/submit-conversion
   keeps using unmodified.
================================ */
const singleFileStorage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "");
    const randomSuffix = crypto.randomBytes(4).toString("hex");
    cb(null, `${Date.now()}-${randomSuffix}-${safeName}`);
  },
});

const uploadSingleFile = multer({
  storage: singleFileStorage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
});

/*
  ─────────────────────────────────────────────────────────────
  FIELD MAP  (all names match the frontend's name="…" attrs)
  ─────────────────────────────────────────────────────────────
  SECTION 1 – Personal Details
    passportPhoto        JPG/JPEG   413×531 px
    studentSignature     JPG/JPEG   300×150 px   (section 9 – Self Declaration)
    finalSignature       JPG/JPEG   300×150 px   (section 11 – Final Declaration)

  SECTION 2 – License Details
    foreignLicense       PDF

  SECTION 4 – Last 6 Months  (conditional on last6MonthsAvailable === "Yes")
    ca40IR               PDF        (conditional on irCheckGiven === "Yes")
    signalReceptionTest  PDF        (conditional on signalReception === "Yes")

  SECTION 5 – Commercial Checkride
    c172CheckrideStatement  PDF     (conditional on commercialCheckride === "C172")
    c172FlightReview        PDF     (conditional on c172PICOption === "flightReview")

  SECTION 6 – PIC Experience
    pic100Statement           PDF
    crossCountry300Statement  PDF
    picCrossCountryStatement  PDF
    instrumentTimeStatement   PDF

  SECTION 7 – Medical & DGCA Exams
    medicalAssessment         PDF
    dgcaExam_airNavigation    PDF   (conditional on checkbox)
    dgcaExam_meteorology      PDF
    dgcaExam_airRegulations   PDF
    dgcaExam_technicalGeneral PDF
    dgcaExam_technicalSpecific PDF
    dgcaExam_compositePaper   PDF

  SECTION 8 – Additional Documents
    rtrCertificate       PDF
    frtolCertificate     PDF
    policeVerification   PDF
    marksheet10          PDF
    marksheet12          PDF
    splDocument          PDF        (conditional on hasSPL === "Yes")
    nameChangeCertificate PDF       (conditional on nameChangeProcessed === "Yes")
  ─────────────────────────────────────────────────────────────
*/

const fields = [
  // Images
  { name: "passportPhoto", maxCount: 1 },
  { name: "studentSignature", maxCount: 1 },
  { name: "finalSignature", maxCount: 1 },

  // License
  { name: "foreignLicense", maxCount: 1 },

  // Last 6 months
  { name: "ca40IR", maxCount: 1 },
  { name: "signalReceptionTest", maxCount: 1 },

  // Checkride
  { name: "c172CheckrideStatement", maxCount: 1 },
  { name: "c172FlightReview", maxCount: 1 },

  // PIC Experience
  { name: "pic100Statement", maxCount: 1 },
  { name: "crossCountry300Statement", maxCount: 1 },
  { name: "picCrossCountryStatement", maxCount: 1 },
  { name: "instrumentTimeStatement", maxCount: 1 },

  // Medical
  { name: "medicalAssessment", maxCount: 1 },

  // DGCA Exams
  { name: "dgcaExam_airNavigation", maxCount: 1 },
  { name: "dgcaExam_meteorology", maxCount: 1 },
  { name: "dgcaExam_airRegulations", maxCount: 1 },
  { name: "dgcaExam_technicalGeneral", maxCount: 1 },
  { name: "dgcaExam_technicalSpecific", maxCount: 1 },
  { name: "dgcaExam_compositePaper", maxCount: 1 },

  // Additional Documents
  { name: "rtrCertificate", maxCount: 1 },
  { name: "frtolCertificate", maxCount: 1 },
  { name: "policeVerification", maxCount: 1 },
  { name: "marksheet10", maxCount: 1 },
  { name: "marksheet12", maxCount: 1 },
  { name: "splDocument", maxCount: 1 },
  { name: "nameChangeCertificate", maxCount: 1 },
];

/* ===============================
   reCAPTCHA (DISABLED)
================================ */
// async function verifyRecaptcha(token) {
//   // reCAPTCHA checks disabled for local/dev execution.
//   console.log("⚠️ reCAPTCHA disabled; skipping verification.");
//   return true;
// }

async function verifyRecaptcha(token) {
  if (!token) return false;
  try {
    const res = await axios.post(
      "https://www.google.com/recaptcha/api/siteverify",
      null,
      {
        params: {
          secret: process.env.RECAPTCHA_SECRET_KEY,
          response: token,
        },
      }
    );
    return res.data.success === true;
  } catch (err) {
    console.error("❌ reCAPTCHA verify error:", err.message);
    return false;
  }
}

/* ===============================
   HELPERS
================================ */
/**
 * Build the list of required file field names based on the submitted formData.
 * Mirrors the exact same logic used in the React frontend's handleSubmit.
 */
function getRequiredFiles(formData) {
  const required = [
    "passportPhoto",
    "foreignLicense",
    "studentSignature",
    "finalSignature",
    "pic100Statement",
    "crossCountry300Statement",
    "picCrossCountryStatement",
    "instrumentTimeStatement",
    "medicalAssessment",
    "rtrCertificate",
    "frtolCertificate",
    "policeVerification",
    "marksheet10",
    "marksheet12",
  ];

  // Section 4 – Last 6 months
  if (
    formData.last6MonthsAvailable === "Yes" &&
    formData.irCheckGiven === "Yes"
  ) {
    required.push("ca40IR");
    if (formData.signalReception === "Yes") {
      required.push("signalReceptionTest");
    }
  }

  // Section 5 – Commercial Checkride
  // §5.8/§2.8: c172PICOption carries the frontend radio's literal label
  // text, not the short key "flightReview" — the old comparison here never
  // matched, so this requirement was enforced only client-side.
  if (formData.commercialCheckride === "C172") {
    required.push("c172CheckrideStatement");
  } else if (
    formData.c172PICOption ===
    "Flight Review / Check Ride on C172 in last 24 months"
  ) {
    required.push("c172FlightReview");
  }

  // Section 8 – SPL
  if (formData.hasSPL === "Yes") {
    required.push("splDocument");
  }

  // Section 8 – Name Change
  if (formData.nameChangeProcessed === "Yes") {
    required.push("nameChangeCertificate");
  }

  // Section 7 – DGCA Exams (dynamic)
  if (Array.isArray(formData.dgcaExamDetails)) {
    formData.dgcaExamDetails.forEach((detail) => {
      required.push(`dgcaExam_${detail.exam}`);
    });
  }

  return required;
}

/* ===============================
   SUBMIT ENDPOINT
================================ */
app.post(
  "/api/submit-conversion",
  upload.fields(fields),
  async (req, res) => {
    try {
      console.log("📥 Received conversion form submission");

      /* ── reCAPTCHA DISABLED ── */
      const recaptchaToken = req.body.recaptchaToken;
      if (!recaptchaToken) {
        return res.status(400).json({
          error: "reCAPTCHA verification required. Please complete the captcha.",
        });
      }
      const isValidRecaptcha = await verifyRecaptcha(recaptchaToken);
      if (!isValidRecaptcha) {
        return res.status(400).json({
          error: "reCAPTCHA verification failed. Please try again.",
        });
      }
      console.log("✅ reCAPTCHA OK");

      /* ── Parse formData ── */
      const formData = { ...req.body, submittedAt: new Date().toISOString() };
      delete formData.recaptchaToken;

      // Parse JSON fields sent as strings
      ["dgcaExams", "sortieRows", "dgcaExamDetails"].forEach((key) => {
        if (formData[key] && typeof formData[key] === "string") {
          try {
            formData[key] = JSON.parse(formData[key]);
          } catch {
            formData[key] = [];
          }
        }
      });

      if (!formData.fullName) {
        return res.status(400).json({ error: "Full name is required." });
      }

      /* ── Collect uploaded files ── */
      const uploadedFiles = Object.values(req.files || {}).flat();

      console.log("📝 Submission:", {
        fullName: formData.fullName,
        email: formData.email,
        filesCount: uploadedFiles.length,
        sortieRows: formData.sortieRows?.length || 0,
        dgcaExamDetails: formData.dgcaExamDetails?.length || 0,
      });

      /* ── Required-files validation (mirrors frontend) ── */
      const requiredFiles = getRequiredFiles(formData);
      const uploadedFieldNames = uploadedFiles.map((f) => f.fieldname);
      const missingFiles = requiredFiles.filter(
        (field) => !uploadedFieldNames.includes(field)
      );

      if (missingFiles.length > 0) {
        console.warn("⚠️ Missing files:", missingFiles);
        return res.status(400).json({
          error: `Missing required files: ${missingFiles.join(", ")}`,
        });
      }

      /* ── Enqueue job (non-blocking) ── */
      const jobId = addJob({ formData, uploadedFiles, uploadDir });
      console.log("✅ Job queued:", jobId);

      return res.json({
        success: true,
        message: "Form submitted successfully! Processing in background.",
        jobId,
        info: "You will receive a confirmation email shortly.",
      });
    } catch (err) {
      console.error("❌ Submit error:", err);
      return res.status(500).json({ error: err.message });
    }
  }
);

/* ===============================
   PER-FILE UPLOAD (Phase 1 — Problem A fix)
   Additive only. /api/submit-conversion above stays live as the rollback
   path; nothing here changes its behavior.
================================ */

/* ── POST /api/upload-file — one file in, identifier out ── */
app.post("/api/upload-file", uploadSingleFile.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file received." });
  }

  return res.json({
    success: true,
    fileId: req.file.filename,
    mimetype: req.file.mimetype,
    originalname: req.file.originalname,
    size: req.file.size,
  });
});

/* ── POST /api/submit-conversion-final — JSON body, files already on disk ──
   Body: { formData, files: { <fieldName>: { fileId, mimetype, originalname } } }
   Reconstructs multer-shaped objects (fieldname, path, mimetype,
   originalname, size) so pdfGenerator and queueService need zero changes.
   §2.3: mimetype MUST be carried through — pdfGenerator partitions
   attachments on it, and a missing mimetype silently drops every
   document from the merged PDF with no thrown error.
────────────────────────────────────────────────────────────────────── */
app.post("/api/submit-conversion-final", async (req, res) => {
  try {
    console.log("📥 Received conversion form submission (final, JSON)");

    // const { formData: rawFormData, files } = req.body || {};

    const { formData: rawFormData, files, recaptchaToken } = req.body || {};

    if (!recaptchaToken) {
      return res.status(400).json({
        error: "reCAPTCHA verification required. Please complete the captcha.",
      });
    }
    const isValidRecaptcha = await verifyRecaptcha(recaptchaToken);
    if (!isValidRecaptcha) {
      return res.status(400).json({
        error: "reCAPTCHA verification failed. Please try again.",
      });
    }
    console.log("✅ reCAPTCHA OK");

    if (!rawFormData || typeof rawFormData !== "object") {
      return res.status(400).json({ error: "formData is required." });
    }

    const formData = { ...rawFormData, submittedAt: new Date().toISOString() };
    delete formData.recaptchaToken;

    // Accept dgcaExams/sortieRows/dgcaExamDetails either as native
    // JSON (preferred over this JSON endpoint) or as JSON strings
    // (defensive — mirrors the multipart route's own parsing).
    ["dgcaExams", "sortieRows", "dgcaExamDetails"].forEach((key) => {
      if (formData[key] && typeof formData[key] === "string") {
        try {
          formData[key] = JSON.parse(formData[key]);
        } catch {
          formData[key] = [];
        }
      }
    });

    if (!formData.fullName) {
      return res.status(400).json({ error: "Full name is required." });
    }

    /* ── Reconstruct multer-shaped file objects, verifying each exists ── */
    const uploadedFiles = [];
    const expiredFields = [];

    for (const [fieldName, fileInfo] of Object.entries(files || {})) {
      if (!fileInfo || !fileInfo.fileId) {
        expiredFields.push(fieldName);
        continue;
      }

      const filePath = path.join(uploadDir, fileInfo.fileId);
      if (!fs.existsSync(filePath)) {
        expiredFields.push(fieldName);
        continue;
      }

      // §2.3: pdfGenerator partitions attachments purely on mimetype. A
      // missing one silently empties both imageFiles and pdfFiles, so the
      // merged PDF would contain the form with no documents attached and
      // the job would still report success. Fail loudly instead — and do
      // NOT infer it from the file extension, which would just be a
      // quieter way of guessing.
      if (!fileInfo.mimetype) {
        console.warn(`⚠️ Missing mimetype for field: ${fieldName}`);
        return res.status(400).json({
          error: `Missing file type for ${fieldName}. Please re-select this document.`,
          expiredFields: [fieldName],
        });
      }

      const stats = fs.statSync(filePath);
      uploadedFiles.push({
        fieldname: fieldName,
        path: filePath,
        mimetype: fileInfo.mimetype,
        originalname: fileInfo.originalname,
        size: stats.size,
      });
    }

    if (expiredFields.length > 0) {
      console.warn("⚠️ Expired/missing uploaded files:", expiredFields);
      return res.status(410).json({
        error: "Some uploaded files are no longer available. Please re-select them.",
        expiredFields,
      });
    }

    /* ── Required-files validation (same rules as /api/submit-conversion) ── */
    const requiredFiles = getRequiredFiles(formData);
    const uploadedFieldNames = uploadedFiles.map((f) => f.fieldname);
    const missingFiles = requiredFiles.filter(
      (field) => !uploadedFieldNames.includes(field)
    );

    if (missingFiles.length > 0) {
      console.warn("⚠️ Missing files:", missingFiles);
      return res.status(400).json({
        error: `Missing required files: ${missingFiles.join(", ")}`,
      });
    }

    /* ── Enqueue job (non-blocking) — identical shape to the multipart route ── */
    const jobId = addJob({ formData, uploadedFiles, uploadDir });
    console.log("✅ Job queued (final):", jobId);

    return res.json({
      success: true,
      message: "Form submitted successfully! Processing in background.",
      jobId,
      info: "You will receive a confirmation email shortly.",
    });
  } catch (err) {
    console.error("❌ Submit-final error:", err);
    return res.status(500).json({ error: err.message });
  }
});

/* ===============================
   ORPHAN UPLOAD CLEANUP (Phase 1, §4.5)
   Hourly sweep — deletes files older than 6 hours from uploadDir. Comfortably
   longer than any observed form session or job processing time, so it can't
   catch an in-flight submission.
================================ */
const ORPHAN_MAX_AGE_MS = 6 * 60 * 60 * 1000;

function sweepOrphanUploads() {
  fs.readdir(uploadDir, (err, entries) => {
    if (err) {
      console.error("⚠️  Orphan sweep: readdir failed:", err.message);
      return;
    }

    const cutoff = Date.now() - ORPHAN_MAX_AGE_MS;
    entries.forEach((name) => {
      const filePath = path.join(uploadDir, name);
      fs.stat(filePath, (statErr, stats) => {
        if (statErr || !stats.isFile() || stats.mtimeMs >= cutoff) return;
        fs.unlink(filePath, (unlinkErr) => {
          if (!unlinkErr) {
            console.log(`🗑️  Orphan sweep deleted: ${filePath}`);
          }
        });
      });
    });
  });
}

setInterval(sweepOrphanUploads, 60 * 60 * 1000);
sweepOrphanUploads(); // also run once at startup

/* ===============================
   OTHER ROUTES
================================ */
app.get("/", (_req, res) =>
  res.send("Conversion & Recency Backend started successfully 🚀")
);

app.get("/api/queue-status", (_req, res) => res.json(getQueueStatus()));

app.get("/api/job-status/:jobId", (req, res) => {
  res.json(getJobStatus(req.params.jobId));
});

app.get("/health", (_req, res) =>
  res.json({ status: "OK", timestamp: new Date().toISOString() })
);

/* ===============================
   MULTER ERROR HANDLER (§2.15 / §4.4)
   Registered after all routes. Without this, a LIMIT_FILE_SIZE rejection
   destroys the connection with no JSON body — the browser sees it as an
   indistinguishable "Network error."
================================ */
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ error: "File exceeds the 2MB size limit." });
    }
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err) {
    console.error("❌ Unhandled error:", err);
    return res.status(500).json({ error: err.message || "Internal server error" });
  }
  next();
});

/* ===============================
   START
================================ */
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
  console.log(`📁 Upload dir: ${uploadDir}`);
  console.log(
    `🔐 reCAPTCHA: ${process.env.RECAPTCHA_SECRET_KEY ? "ENABLED" : "DISABLED ⚠️"}`
  );
});

// §4.6: avoid proxy-vs-Node keep-alive races on Render.
server.keepAliveTimeout = 120000;
server.headersTimeout = 130000;