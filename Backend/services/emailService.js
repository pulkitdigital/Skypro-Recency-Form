// // Backend/services/emailService.js
// require("dotenv").config();
// const fs = require("fs");
// const brevo = require("@getbrevo/brevo");

// /* ==========================
//    BREVO API CLIENT (SINGLETON)
// ========================== */

// let apiInstance;
// let isVerified = false;

// function createBrevoClient() {
//   if (apiInstance) return apiInstance;

//   const apiKey = process.env.BREVO_API_KEY;
//   if (!apiKey) throw new Error("❌ BREVO_API_KEY missing in .env");

//   console.log("📧 Initializing Brevo API client...");
//   apiInstance = new brevo.TransactionalEmailsApi();
//   apiInstance.authentications["apiKey"].apiKey = apiKey;

//   return apiInstance;
// }

// /* ==========================
//    VERIFY API KEY (ONE TIME)
// ========================== */

// async function verifyConnection() {
//   if (isVerified) return;

//   const client = createBrevoClient();

//   try {
//     console.log("🔍 Verifying Brevo API key...");
//     const accountApi = new brevo.AccountApi();
//     accountApi.authentications["apiKey"].apiKey = process.env.BREVO_API_KEY;
//     await accountApi.getAccount();
//     console.log("✅ Brevo API key verified successfully");
//     isVerified = true;
//   } catch (error) {
//     console.error("❌ Brevo API verification failed:", error.message);
//     throw new Error(`Brevo API Error: ${error.message}`);
//   }
// }

// /* ==========================
//    EMAIL SENDER WITH RETRY
// ========================== */

// async function sendAdminEmail({ formData, pdfPath, uploadedFiles = [] }) {
//   await verifyConnection();
//   const client = createBrevoClient();

//   const safeName = (formData.fullName || "Student")
//     .trim()
//     .replace(/\s+/g, "-")
//     .replace(/[^a-zA-Z0-9-]/g, "");

//   const FROM_EMAIL = process.env.MAIL_FROM;
//   const FROM_NAME = "SkyPro Aviation";
//   const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

//   if (!FROM_EMAIL || !ADMIN_EMAIL) {
//     throw new Error("❌ MAIL_FROM or ADMIN_EMAIL missing in .env");
//   }

//   /* ════════════════════════════════════════
//      ATTACHMENT BUILDER
     
//      pdfPath can now be:
//        - a string (old behavior) → treated as mergedPdfPath
//        - an object { formPdfPath, mergedPdfPath } → new behavior
//   ════════════════════════════════════════ */

//   let formPdfPath = null;
//   let docsPdfPath = null;
//   let mergedPdfPath = null;

//   if (pdfPath && typeof pdfPath === "object") {
//     // generatePDF returns { formPdfPath, docsPdfPath, mergedPdfPath }
//     formPdfPath   = pdfPath.formPdfPath;
//     docsPdfPath   = pdfPath.docsPdfPath;   // null if no docs uploaded
//     mergedPdfPath = pdfPath.mergedPdfPath;
//   } else if (pdfPath && typeof pdfPath === "string") {
//     // Legacy fallback
//     formPdfPath   = pdfPath;
//     mergedPdfPath = pdfPath;
//   }

//   /* ── Admin gets 2 attachments ──
//      1. Form-only PDF  → clean admission form (always)
//      2. Docs-only PDF  → uploaded documents only (only if student uploaded files)
//   ─────────────────────────────── */
//   const adminAttachments = [];

//   // Attachment 1: Form-only PDF (always)
//   if (formPdfPath && fs.existsSync(formPdfPath)) {
//     adminAttachments.push({
//       name: `${safeName}-Admission-Form.pdf`,
//       content: fs.readFileSync(formPdfPath).toString("base64"),
//     });
//     console.log("📎 Admin attachment 1: Form-only PDF");
//   }

//   // Attachment 2: Docs-only PDF (only when student uploaded documents)
//   if (docsPdfPath && fs.existsSync(docsPdfPath)) {
//     adminAttachments.push({
//       name: `${safeName}-Supporting-Documents.pdf`,
//       content: fs.readFileSync(docsPdfPath).toString("base64"),
//     });
//     console.log("📎 Admin attachment 2: Docs-only PDF");
//   } else {
//     console.log("ℹ️  No uploaded documents — admin receives form only");
//   }

//   /* ── Student gets 1 attachment ──
//      Merged PDF: form + all documents
//   ─────────────────────────────── */
//   const studentAttachments = [];

//   if (mergedPdfPath && fs.existsSync(mergedPdfPath)) {
//     studentAttachments.push({
//       name: `${safeName}-Conversion-Recency-Form.pdf`,
//       content: fs.readFileSync(mergedPdfPath).toString("base64"),
//     });
//     console.log("📎 Student attachment: Merged PDF (form + documents)");
//   }

//   /* ==========================
//      RETRY HELPER
//   ========================== */

//   const sendWithRetry = async (emailData, label, maxRetries = 3) => {
//     for (let attempt = 1; attempt <= maxRetries; attempt++) {
//       try {
//         console.log(`📤 Sending ${label} (Attempt ${attempt}/${maxRetries})...`);
//         const result = await client.sendTransacEmail(emailData);
//         console.log(`✅ ${label} sent successfully | Message ID: ${result.messageId}`);
//         return result;
//       } catch (error) {
//         console.error(`❌ ${label} Attempt ${attempt} failed:`, error.message);
//         if (attempt === maxRetries) {
//           throw new Error(`${label} failed after ${maxRetries} attempts: ${error.message}`);
//         }
//         const waitTime = attempt * 3000;
//         console.log(`⏳ Waiting ${waitTime / 1000}s before retry...`);
//         await new Promise((resolve) => setTimeout(resolve, waitTime));
//       }
//     }
//   };

//   /* ==========================
//      EMAIL CONTENT HELPERS
//   ========================== */

//   const formatExamName = (examKey) => {
//     const examNames = {
//       airNavigation:    "Air Navigation",
//       meteorology:      "Meteorology",
//       airRegulations:   "Air Regulations",
//       technicalGeneral: "Technical General",
//       technicalSpecific:"Technical Specific",
//       compositePaper:   "Composite Paper (Meteorology + Navigation)",
//       // ── aliases / legacy keys from frontend ──
//       aviation:         "Aviation Meteorology",
//       aviationMet:      "Aviation Meteorology",
//       aviationMeteor:   "Aviation Meteorology",
//       airLaw:           "Air Regulations",
//       naviation:        "Air Navigation",
//     };
//     if (examNames[examKey]) return examNames[examKey];
//     // Fallback: camelCase → Title Case
//     return examKey
//       .replace(/([A-Z])/g, " $1")
//       .replace(/^./, (s) => s.toUpperCase())
//       .trim();
//   };

//   // Sortie summary
//   let sortieSummary = "";
//   if (formData.sortieRows && formData.sortieRows.length > 0) {
//     let totalDayPIC = 0, totalNightPIC = 0, totalIF = 0;
//     let totalNightPICLDG = 0, totalNightPICTO = 0;

//     formData.sortieRows.forEach((row) => {
//       const hours = parseInt(row.hours) || 0;
//       const minutes = parseInt(row.minutes) || 0;
//       const totalTime = hours + minutes / 60;

//       if (row.typeOfFlight === "Day PIC") totalDayPIC += totalTime;
//       if (row.typeOfFlight === "Night PIC") {
//         totalNightPIC += totalTime;
//         totalNightPICLDG += parseInt(row.ldg) || 0;
//         totalNightPICTO  += parseInt(row.to)  || 0;
//       }
//       if (row.typeOfFlight === "IF") totalIF += totalTime;
//     });

//     sortieSummary = `
//       <div style="background-color: #eff6ff; padding: 15px; border-radius: 8px; margin: 15px 0;">
//         <h4 style="color: #1e40af; margin-top: 0;">Last 6 Months Flying Summary</h4>
//         <p style="margin: 5px 0;"><strong>Total Day PIC:</strong> ${Math.floor(totalDayPIC)}h ${Math.round((totalDayPIC % 1) * 60)}m</p>
//         <p style="margin: 5px 0;"><strong>Total Night PIC:</strong> ${Math.floor(totalNightPIC)}h ${Math.round((totalNightPIC % 1) * 60)}m</p>
//         <p style="margin: 5px 0;"><strong>Total Night LDG:</strong> ${totalNightPICLDG}</p>
//         <p style="margin: 5px 0;"><strong>Total Night TO:</strong> ${totalNightPICTO}</p>
//         <p style="margin: 5px 0;"><strong>Total IF:</strong> ${Math.floor(totalIF)}h ${Math.round((totalIF % 1) * 60)}m</p>
//       </div>
//     `;
//   }

//   // DGCA exams list
//   let dgcaExamsList = "";
//   if (formData.dgcaExamDetails && formData.dgcaExamDetails.length > 0) {
//     dgcaExamsList = `
//       <div style="background-color: #f0fdf4; padding: 15px; border-radius: 8px; margin: 15px 0;">
//         <h4 style="color: #166534; margin-top: 0;">DGCA Exams Cleared</h4>
//         <ul style="margin: 10px 0; padding-left: 20px;">
//           ${formData.dgcaExamDetails
//             .map((exam) => {
//               const examName = formatExamName(exam.exam);
//               let statusBadge = "";
//               if (exam.validity === "Expired") {
//                 statusBadge = '<span style="color: #dc2626; font-weight: bold;">❌ EXPIRED</span>';
//               } else if (exam.validity === "SPL Exam Required") {
//                 statusBadge = '<span style="color: #f59e0b; font-weight: bold;">⚠️ SPL EXAM REQUIRED</span>';
//               } else {
//                 statusBadge = `<span style="color: #059669;">✅ Valid until ${exam.validity}</span>`;
//               }
//               return `
//                 <li>
//                   <strong>${examName}:</strong>
//                   Result Date: ${exam.resultDate || "N/A"}<br>
//                   Status: ${statusBadge}
//                 </li>
//               `;
//             })
//             .join("")}
//         </ul>
//       </div>
//     `;
//   }

//   /* ==========================
//      ADMIN EMAIL
//      — 2 attachments:
//        [1] Admission Form PDF
//        [2] Supporting Documents PDF (if any)
//   ========================== */

//   const adminEmail = new brevo.SendSmtpEmail();
//   adminEmail.sender = { name: FROM_NAME, email: FROM_EMAIL };
//   adminEmail.to = [{ email: ADMIN_EMAIL }];
//   adminEmail.subject = `New Conversion & Recency Application – ${formData.fullName}`;
//   adminEmail.htmlContent = `
//     <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
//       <h2 style="color: #2563eb; border-bottom: 2px solid #2563eb; padding-bottom: 10px;">
//         New Conversion & Recency Application Received
//       </h2>

//       <!-- Attachment note -->
//       <div style="background-color: #fef9c3; border-left: 4px solid #f59e0b; padding: 12px 15px; border-radius: 4px; margin-bottom: 20px;">
//         <p style="margin: 0; color: #92400e; font-size: 14px;">
//           📎 <strong>Attachments in this email:</strong><br>
//           &nbsp;&nbsp;1. <strong>${safeName}-Admission-Form.pdf</strong> — Filled admission form<br>
//           ${adminAttachments.length > 1
//             ? `&nbsp;&nbsp;2. <strong>${safeName}-Supporting-Documents.pdf</strong> — Student's uploaded documents`
//             : "&nbsp;&nbsp;<em>(No separate documents uploaded by student)</em>"
//           }
//         </p>
//       </div>

//       <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; margin: 20px 0;">
//         <h3 style="color: #1f2937; margin-top: 0;">Student Information</h3>
//         <table style="width: 100%; border-collapse: collapse;">
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Full Name:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.fullName}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Age:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.age}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Gender:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.gender}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Mobile:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.mobile}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Email:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.email}</td>
//           </tr>
//         </table>
//       </div>

//       <div style="background-color: #fef3c7; padding: 15px; border-radius: 8px; margin: 20px 0;">
//         <h3 style="color: #92400e; margin-top: 0;">License Details</h3>
//         <table style="width: 100%; border-collapse: collapse;">
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Contracting State:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.contractingState}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>License Validity:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.licenseValidity || "N/A"}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>License Endorsement:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.licenseEndorsement}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Total SE Hours:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.totalSEHours}:${formData.totalSEMinutes}</td>
//           </tr>
//           ${formData.licenseEndorsement === "SE ME IR" ? `
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Total ME Hours:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.totalMEHours}:${formData.totalMEMinutes}</td>
//           </tr>
//           ` : ""}
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Total Hours:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.totalHours}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Aircraft Types:</strong></td>
//             <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.aircraftTypes}</td>
//           </tr>
//           <tr>
//             <td style="padding: 8px;"><strong>Last Flight Date:</strong></td>
//             <td style="padding: 8px;">${formData.lastFlightDate || "N/A"}</td>
//           </tr>
//         </table>
//       </div>

//       ${sortieSummary}

//       ${formData.last6MonthsAvailable === "Yes" ? `
//       <div style="background-color: #f0f9ff; padding: 15px; border-radius: 8px; margin: 20px 0;">
//         <h3 style="color: #075985; margin-top: 0;">IR Check & Signal Reception</h3>
//         <p style="margin: 5px 0;"><strong>IR Check Aircraft:</strong> ${formData.irCheckAircraft || "N/A"}</p>
//         <p style="margin: 5px 0;"><strong>IR Check Date:</strong> ${formData.irCheckDate || "N/A"}</p>
//         <p style="margin: 5px 0;"><strong>IR Check Validity:</strong> ${formData.irCheckValidity || "N/A"}</p>
//         ${formData.signalReception === "Yes" ? `
//         <p style="margin: 5px 0;"><strong>Signal Reception Date:</strong> ${formData.signalReceptionDate || "N/A"}</p>
//         <p style="margin: 5px 0;"><strong>Signal Reception Validity:</strong> ${formData.signalReceptionValidity || "N/A"}</p>
//         ` : ""}
//       </div>
//       ` : ""}

//       <div style="background-color: #fdf4ff; padding: 15px; border-radius: 8px; margin: 20px 0;">
//         <h3 style="color: #701a75; margin-top: 0;">PIC Experience</h3>
//         <p style="margin: 5px 0;"><strong>Total PIC Experience:</strong> ${formData.totalPICExperience} hours</p>
//         <p style="margin: 5px 0;"><strong>Total PIC Cross Country:</strong> ${formData.totalPICCrossCountry} hours</p>
//         <p style="margin: 5px 0;"><strong>Total Instrument Time:</strong> ${formData.totalInstrumentTime} hours</p>
//       </div>

//       ${dgcaExamsList}

//       <div style="background-color: #ecfdf5; padding: 15px; border-radius: 8px; margin: 20px 0;">
//         <h3 style="color: #065f46; margin-top: 0;">Medical & Additional Info</h3>
//         <p style="margin: 5px 0;"><strong>Medical Validity:</strong> ${formData.medicalValidity || "N/A"}</p>
//         <p style="margin: 5px 0;"><strong>RTR Validity:</strong> ${formData.rtrValidity || "N/A"}</p>
//         <p style="margin: 5px 0;"><strong>Police Verification Date:</strong> ${formData.policeVerificationDate || "N/A"}</p>
//         <p style="margin: 5px 0;"><strong>Name Change Processed:</strong> ${formData.nameChangeProcessed || "No"}</p>
//       </div>

//       <p style="color: #6b7280; margin: 15px 0;">
//         <strong>Submitted:</strong> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
//       </p>

//       ${formData.hearAboutUs ? `
//       <p style="color: #6b7280; margin: 5px 0;">
//         <strong>How they heard about us:</strong> ${formData.hearAboutUs}
//       </p>
//       ` : ""}

//       <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">
//       <p style="color: #6b7280; font-size: 12px;">
//         This is an automated notification from the SkyPro Aviation Conversion & Recency system.
//       </p>
//     </div>
//   `;
//   adminEmail.attachment = adminAttachments;

//   /* ==========================
//      STUDENT CONFIRMATION EMAIL
//      — 1 attachment: merged PDF (form + all uploaded docs)
//   ========================== */

//   const studentEmail = new brevo.SendSmtpEmail();
//   studentEmail.sender = { name: FROM_NAME, email: FROM_EMAIL };
//   studentEmail.to = [{ email: formData.email, name: formData.fullName }];
//   studentEmail.subject = "Conversion & Recency Application Received – SkyPro Aviation";
//   studentEmail.htmlContent = `
//     <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
//       <div style="text-align: center; margin-bottom: 30px;">
//         <h1 style="color: #2563eb; margin: 0;">SkyPro Aviation</h1>
//         <p style="color: #6b7280; margin: 5px 0;">Excellence in Aviation Training</p>
//       </div>

//       <div style="background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); color: white; padding: 20px; border-radius: 8px; margin-bottom: 30px;">
//         <h2 style="margin: 0 0 10px 0;">Application Received Successfully! ✓</h2>
//         <p style="margin: 0; opacity: 0.9;">Thank you for choosing SkyPro Aviation</p>
//       </div>

//       <p style="font-size: 16px; line-height: 1.6;">Dear <strong>${formData.fullName}</strong>,</p>

//       <p style="font-size: 15px; line-height: 1.6; color: #374151;">
//         We are pleased to confirm that your <strong>Conversion & Recency</strong> application
//         has been successfully received and is now being processed by our training team.
//       </p>

//       <div style="background-color: #fef3c7; border-left: 4px solid #f59e0b; padding: 15px; margin: 20px 0; border-radius: 4px;">
//         <p style="margin: 0; color: #92400e;">
//           <strong>⏳ Next Steps:</strong><br>
//           Our training team will review your application and flying experience. We will contact you within
//           2-3 business days to discuss your training schedule and requirements.
//         </p>
//       </div>

//       <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; margin: 20px 0;">
//         <h3 style="color: #1f2937; margin-top: 0;">Your Application Summary</h3>
//         <p style="margin: 5px 0;"><strong>License Type:</strong> ${formData.licenseEndorsement}</p>
//         <p style="margin: 5px 0;"><strong>Contracting State:</strong> ${formData.contractingState}</p>
//         <p style="margin: 5px 0;"><strong>Total Hours:</strong> ${formData.totalHours}</p>
//         <p style="margin: 5px 0;"><strong>Submitted:</strong> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
//       </div>

//       <div style="background-color: #dbeafe; border-left: 4px solid #2563eb; padding: 15px; margin: 20px 0; border-radius: 4px;">
//         <p style="margin: 0; color: #1e40af;">
//           <strong>📋 Important:</strong><br>
//           Please keep your foreign license and all required documents ready. Our team may request
//           additional information during the review process.
//         </p>
//       </div>

//       <p style="font-size: 14px; line-height: 1.6; color: #6b7280;">
//         📎 A copy of your complete application form and submitted documents is attached to this email for your records.
//       </p>

//       <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">

//       <div style="text-align: center; color: #6b7280; font-size: 14px;">
//         <p style="margin: 5px 0;"><strong>Best Regards,</strong></p>
//         <p style="margin: 5px 0;"><strong>SkyPro Aviation Training Team</strong></p>
//         <p style="margin: 5px 0;">📧 ${ADMIN_EMAIL}</p>
//         <p style="margin: 5px 0;">📞 +91 8955804726</p>
//         <p style="margin: 5px 0;">
//           💬 <a href="wa.link/nvj9u8"
//               target="_blank"
//               style="color:#25D366; text-decoration:none; font-weight:500;">
//               Connect with us on WhatsApp
//             </a>
//         </p>
//         <p style="margin: 15px 0 5px 0; font-size: 12px; color: #9ca3af;">
//           This is an automated confirmation email. Please do not reply to this message.
//         </p>
//       </div>
//     </div>
//   `;
//   studentEmail.attachment = studentAttachments;

//   /* ==========================
//      SEND BOTH EMAILS IN PARALLEL
//   ========================== */

//   console.log("🚀 Sending emails via Brevo API...");
//   console.log(`   Admin will receive ${adminAttachments.length} attachment(s)`);
//   console.log(`   Student will receive ${studentAttachments.length} attachment(s)`);

//   try {
//     await Promise.all([
//       sendWithRetry(adminEmail, "Admin Email"),
//       sendWithRetry(studentEmail, "Student Confirmation"),
//     ]);
//     console.log("✅ All emails sent successfully via Brevo API!");
//   } catch (error) {
//     console.error("❌ Email sending failed:", error);
//     throw error;
//   }
// }

// module.exports = sendAdminEmail;
































// Backend/services/emailService.js
require("dotenv").config();
const fs = require("fs");
const brevo = require("@getbrevo/brevo");

/* ==========================
   BREVO API CLIENT (SINGLETON)
========================== */

let apiInstance;
let isVerified = false;

function createBrevoClient() {
  if (apiInstance) return apiInstance;

  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) throw new Error("❌ BREVO_API_KEY missing in .env");

  console.log("📧 Initializing Brevo API client...");
  apiInstance = new brevo.TransactionalEmailsApi();
  apiInstance.authentications["apiKey"].apiKey = apiKey;

  return apiInstance;
}

/* ==========================
   VERIFY API KEY (ONE TIME)
========================== */

async function verifyConnection() {
  if (isVerified) return;

  const client = createBrevoClient();

  try {
    console.log("🔍 Verifying Brevo API key...");
    const accountApi = new brevo.AccountApi();
    accountApi.authentications["apiKey"].apiKey = process.env.BREVO_API_KEY;
    await accountApi.getAccount();
    console.log("✅ Brevo API key verified successfully");
    isVerified = true;
  } catch (error) {
    console.error("❌ Brevo API verification failed:", error.message);
    throw new Error(`Brevo API Error: ${error.message}`);
  }
}

/* ==========================
   ✅ SAFE ATTACHMENT BUILDER + SIZE BUDGETS

   Brevo's transactional ceiling is 20MB per email INCLUDING the HTML body,
   and attachments travel as inline base64 (+33%).

   The previous guard compared each file's RAW size against 20MB, which is
   the wrong quantity twice over: wrong unit (raw, not encoded — the
   .toString("base64") was on the very next line) and wrong scope (per
   file, not per email). A 16.01MB docs PDF passed it and reached Brevo as
   ~21.3MB of base64 → HTTP 400 on every attempt.

   Two independent bounds are enforced now:

     1. ATTACHMENT_MAX_RAW — per attachment. Brevo's own documentation says
        each attachment "should be less than 4MB"; whether that is advisory
        or enforced is undocumented, so 3.5MB is safe either way. Tunable
        via BREVO_ATTACHMENT_MAX_RAW without a code change. pdfGenerator
        reads the same variable to bound the doc parts it emits.

     2. PER_EMAIL_ENCODED_BUDGET — Σ base64 bytes plus a body margin, per
        email. Attachments that do not fit are packed into a further email
        rather than dropped.
========================== */

// Hard backstop only. Nothing should reach it: pdfGenerator bounds the doc
// parts, and packIntoEmails bounds each email.
const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024;

// Per-email ceiling for Σ base64 bytes — 19MB against Brevo's 20MB.
const PER_EMAIL_ENCODED_BUDGET = 19 * 1024 * 1024;

// Reserve for htmlContent plus the JSON envelope (the templates run ~15–20KB).
const BODY_MARGIN_BYTES = 256 * 1024;

// Per-attachment raw ceiling. Keep in step with pdfGenerator's own default.
const ATTACHMENT_MAX_RAW =
  Number(process.env.BREVO_ATTACHMENT_MAX_RAW) || 3.5 * 1024 * 1024;

// Exact base64 length of n raw bytes: 4 output chars per 3-byte group, padded.
const encodedSize = (n) => Math.ceil(n / 3) * 4;

const mb = (n) => `${(n / 1024 / 1024).toFixed(2)}MB`;

const fileSize = (p) => {
  try {
    return p && fs.existsSync(p) ? fs.statSync(p).size : 0;
  } catch (_) {
    return 0;
  }
};

// Populated by buildAttachment / packIntoEmails when an attachment is dropped,
// and returned to the caller so the skip is recorded on the Sheet rather than
// being visible only in the logs. Reset per send.
let skippedAttachments = [];

function buildAttachment(filePath, fileName) {
  if (!filePath || !fs.existsSync(filePath)) {
    console.log(`ℹ️  Attachment skipped (not found): ${fileName}`);
    return null;
  }

  const buf = fs.readFileSync(filePath);

  if (buf.length > MAX_ATTACHMENT_SIZE) {
    const sizeMb = mb(buf.length);
    console.error(
      `⚠️  Attachment too large – skipped: ${fileName} (${sizeMb} > ${MAX_ATTACHMENT_SIZE / 1024 / 1024}MB backstop)`
    );
    skippedAttachments.push({ name: fileName, size: sizeMb });
    return null;
  }

  if (buf.length > ATTACHMENT_MAX_RAW) {
    // Not fatal — it still gets sent. Logged because it means the part
    // builder produced something larger than intended.
    console.warn(
      `⚠️  Attachment over the ${mb(ATTACHMENT_MAX_RAW)} per-file target: ${fileName} (${mb(buf.length)})`
    );
  }

  console.log(
    `📎 Attachment ready: ${fileName} (${mb(buf.length)} raw, ${mb(encodedSize(buf.length))} encoded)`
  );

  return {
    name: fileName,
    content: buf.toString("base64"),
    raw: buf.length,
  };
}

/* ==========================
   TOTAL ENCODED-SIZE GUARD

   Greedy bin-pack into groups where
     Σ ceil(raw/3)*4 + BODY_MARGIN_BYTES ≤ PER_EMAIL_ENCODED_BUDGET.
   Input order is preserved, so the Form PDF leads the first email.

   An attachment too large to fit an email of its own is recorded as skipped
   rather than guaranteeing a 400. That is unreachable while pdfGenerator
   bounds its parts — it is here so the bound holds regardless of the caller.
========================== */

function packIntoEmails(attachments) {
  const budget = PER_EMAIL_ENCODED_BUDGET - BODY_MARGIN_BYTES;
  const groups = [];
  let current = [];
  let currentEncoded = 0;

  for (const att of attachments) {
    const enc = encodedSize(att.raw);

    if (enc > budget) {
      console.error(
        `⚠️  Attachment exceeds a whole email's budget – skipped: ${att.name} ` +
          `(${mb(att.raw)} raw, ${mb(enc)} encoded > ${mb(budget)})`
      );
      skippedAttachments.push({ name: att.name, size: mb(att.raw) });
      continue;
    }

    if (current.length > 0 && currentEncoded + enc > budget) {
      groups.push(current);
      current = [];
      currentEncoded = 0;
    }

    current.push(att);
    currentEncoded += enc;
  }

  if (current.length > 0) groups.push(current);

  groups.forEach((g, i) => {
    const enc = g.reduce((s, a) => s + encodedSize(a.raw), 0);
    console.log(
      `📦 Email ${i + 1}/${groups.length}: ${g.length} attachment(s), ` +
        `${mb(enc)} encoded + ${mb(BODY_MARGIN_BYTES)} margin (budget ${mb(PER_EMAIL_ENCODED_BUDGET)})`
    );
  });

  return groups;
}

/* ==========================
   MAIN EMAIL FUNCTION
========================== */

async function sendAdminEmail({
  formData,
  pdfPath,
  uploadedFiles = [],
  // Recorded in Sheet column CI by the time this runs (Drive now precedes
  // email), so the emails can carry a link as a backstop. Absent until the
  // Apps Script is redeployed as a new version — the notice degrades to
  // omitting the link rather than printing "undefined".
  driveFolderUrl = null,
  // Step idempotency: a job retried for an unrelated reason must not re-send
  // an email that already went out. queueService passes false for whichever
  // recipient is already done.
  sendAdmin = true,
  sendStudent = true,
}) {
  await verifyConnection();
  const client = createBrevoClient();

  // Brevo API calls made by this invocation — surfaced so per-job quota
  // usage is visible in the logs rather than inferred from the email count.
  let brevoAttempts = 0;
  let brevoSent = 0;

  const safeName = (formData.fullName || "Student")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "");

  const FROM_EMAIL = process.env.MAIL_FROM;
  const FROM_NAME = "SkyPro Aviation";
  const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

  if (!FROM_EMAIL || !ADMIN_EMAIL) {
    throw new Error("❌ MAIL_FROM or ADMIN_EMAIL missing in .env");
  }

  // ── Fix: combine split HH:MM fields ──
  formData.totalPICExperience = `${formData.totalPICExperienceHours || "0"}:${String(formData.totalPICExperienceMinutes || "0").padStart(2, "0")}`;
  formData.totalPICCrossCountry = `${formData.totalPICCrossCountryHours || "0"}:${String(formData.totalPICCrossCountryMinutes || "0").padStart(2, "0")}`;

  /* ── Parse pdfPath ──
     Three accepted shapes, so the rollback route and any older caller keep
     working unchanged:
       string                                        → legacy
       { formPdfPath, docsPdfPath, mergedPdfPath }   → pre-parts
       { …, docsParts: [{ path, size }] }            → current
  ── */
  let formPdfPath = null;
  let docsPdfPath = null;
  let mergedPdfPath = null;
  let docsParts = [];

  if (pdfPath && typeof pdfPath === "object") {
    formPdfPath   = pdfPath.formPdfPath;
    docsPdfPath   = pdfPath.docsPdfPath;
    mergedPdfPath = pdfPath.mergedPdfPath;
    docsParts     = Array.isArray(pdfPath.docsParts) ? pdfPath.docsParts : [];
  } else if (pdfPath && typeof pdfPath === "string") {
    formPdfPath   = pdfPath;
    mergedPdfPath = pdfPath;
  }

  /* ── Admin attachments ──
     1. Form-only PDF  (always)
     2. The documents — as size-bounded parts when pdfGenerator produced
        them, otherwise the single Docs-Only PDF (pre-parts callers).

     Every document stays attached whatever the document count: the parts
     are bounded per attachment, and packIntoEmails spreads them across as
     many emails as the per-email encoded budget needs.
  ─────────────────────────── */
  skippedAttachments = [];

  const adminAttachments = [];

  const att1 = buildAttachment(formPdfPath, `${safeName}-Admission-Form.pdf`);
  if (att1) {
    adminAttachments.push(att1);
    console.log("📎 Admin attachment 1: Form-only PDF");
  }

  if (docsParts.length > 0) {
    docsParts.forEach((part, i) => {
      const label =
        docsParts.length === 1
          ? `${safeName}-Supporting-Documents.pdf`
          : `${safeName}-Supporting-Documents-${i + 1}-of-${docsParts.length}.pdf`;
      const att = buildAttachment(part.path, label);
      if (att) adminAttachments.push(att);
    });
    console.log(
      `📎 Admin attachments 2+: ${docsParts.length} document part(s)`
    );
  } else {
    // Pre-parts shape. Only read the file when it can actually be sent —
    // reading a 16MB PDF and base64-ing it only to drop it would cost ~38MB
    // of transient memory on a 512MB instance for nothing.
    const docsRaw = fileSize(docsPdfPath);
    if (docsRaw === 0) {
      console.log("ℹ️  No uploaded documents — admin receives form only");
    } else if (
      encodedSize(docsRaw) + BODY_MARGIN_BYTES >
      PER_EMAIL_ENCODED_BUDGET
    ) {
      console.error(
        `⚠️  Docs PDF cannot fit an email and no parts were supplied – skipped: ` +
          `${mb(docsRaw)} raw, ${mb(encodedSize(docsRaw))} encoded`
      );
      skippedAttachments.push({
        name: `${safeName}-Supporting-Documents.pdf`,
        size: mb(docsRaw),
      });
    } else {
      const att2 = buildAttachment(
        docsPdfPath,
        `${safeName}-Supporting-Documents.pdf`
      );
      if (att2) {
        adminAttachments.push(att2);
        console.log("📎 Admin attachment 2: Docs-only PDF");
      }
    }
  }

  const adminGroups = packIntoEmails(adminAttachments);

  // Anything dropped so far belongs to the admin email; anything dropped
  // after this point belongs to the student's.
  const adminSkipped = [...skippedAttachments];
  const skippedBeforeStudent = skippedAttachments.length;

  /* ── Student attachment ──
     The merged PDF when it fits one email (the overwhelmingly common case,
     and byte-for-byte what it has always been). When it does not, the
     student gets the same Form + parts split as admin rather than nothing.
  ─────────────────────────── */
  const studentAttachments = [];
  const mergedRaw = fileSize(mergedPdfPath);
  const mergedFitsOneEmail =
    mergedRaw > 0 &&
    encodedSize(mergedRaw) + BODY_MARGIN_BYTES <= PER_EMAIL_ENCODED_BUDGET &&
    mergedRaw <= MAX_ATTACHMENT_SIZE;

  if (mergedFitsOneEmail) {
    const attStudent = buildAttachment(
      mergedPdfPath,
      `${safeName}-Conversion-Recency-Form.pdf`
    );
    if (attStudent) {
      studentAttachments.push(attStudent);
      console.log("📎 Student attachment: Merged PDF (form + documents)");
    }
  } else if (mergedRaw > 0) {
    console.log(
      `ℹ️  Merged PDF too large for one email (${mb(mergedRaw)} raw, ` +
        `${mb(encodedSize(mergedRaw))} encoded) — sending form + document parts instead`
    );
    // Reuse the admin attachment objects: already read and encoded, and
    // Brevo gets its own copy per payload.
    adminAttachments.forEach((a) => studentAttachments.push(a));
  }

  const studentGroups = packIntoEmails(studentAttachments);
  const studentSkipped = skippedAttachments.slice(skippedBeforeStudent);

  // Warning banner injected into whichever email lost an attachment, so the
  // recipient is told rather than silently receiving a mail with no PDF.
  const oversizeNotice = (skipped) =>
    skipped.length === 0
      ? ""
      : `
      <div style="background-color: #fee2e2; border-left: 4px solid #dc2626; padding: 15px; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 0; color: #991b1b;">
          <strong>⚠️ Attachment could not be included</strong><br>
          ${skipped
            .map((s) => `<strong>${s.name}</strong> (${s.size})`)
            .join("<br>")}
          <br><br>
          The file exceeded the email attachment limit and could not be sent.
          ${driveFolderUrl
            ? `A copy is available in Google Drive: <a href="${driveFolderUrl}">${driveFolderUrl}</a>`
            : "Please contact support to obtain a copy."}
        </p>
      </div>
    `;

  // Header injected into every email of a multi-part set, so neither
  // recipient has to guess whether more is coming or which files arrived.
  const partNotice = (part, total, group) =>
    total <= 1
      ? ""
      : `
      <div style="background-color: #eff6ff; border-left: 4px solid #2563eb; padding: 15px; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 0; color: #1e40af;">
          <strong>📬 Part ${part} of ${total}</strong><br>
          The documents were too large for a single email, so they have been
          split across ${total} emails. This one contains:
          <br>
          ${group.map((a) => `&nbsp;&nbsp;• <strong>${a.name}</strong>`).join("<br>")}
          ${driveFolderUrl
            ? `<br><br>All files together: <a href="${driveFolderUrl}">${driveFolderUrl}</a>`
            : ""}
        </p>
      </div>
    `;

  /* ==========================
     RETRY HELPER
  ========================== */

  /* The SDK is axios-based (@getbrevo/brevo depends on axios), so
     error.message is only the generic "Request failed with status code 400".
     Brevo's actual explanation lives in error.response.data and used to be
     discarded on every attempt — which is why the 4 Nov 2026 incident could
     not be diagnosed from the logs. Status and body are now logged on every
     failure.

     A 4xx other than 429 is deterministic: retrying it produced nine
     identical doomed calls per email (3 email attempts × 3 job attempts).
     Those are marked nonRetryable and thrown on the first attempt, which
     queueService also honours to skip the remaining job attempts. */

  const RETRY_AFTER_CAP_MS = 60 * 1000;

  const sendWithRetry = async (emailData, label, maxRetries = 3) => {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      brevoAttempts++;
      try {
        console.log(`📤 Sending ${label} (Attempt ${attempt}/${maxRetries})...`);
        const result = await client.sendTransacEmail(emailData);
        brevoSent++;
        const messageId =
          result?.messageId ?? result?.body?.messageId ?? "n/a";
        console.log(`✅ ${label} sent successfully | Message ID: ${messageId}`);
        return result;
      } catch (error) {
        const status =
          error?.response?.status ?? error?.statusCode ?? error?.status ?? null;

        let body;
        try {
          body = JSON.stringify(
            error?.response?.data ?? error?.response?.body ?? null
          );
        } catch (_) {
          body = String(error?.response?.data);
        }

        console.error(
          `❌ ${label} Attempt ${attempt} failed | status=${status} | ` +
            `body=${body} | message=${error.message}`
        );

        // No response at all → network/transport, worth retrying.
        // 429 → rate limited, worth retrying.
        // 5xx → Brevo-side, worth retrying.
        // Any other 4xx → deterministic, retrying cannot help.
        const retryable = status === null || status === 429 || status >= 500;

        if (!retryable) {
          console.error(
            `⛔ ${label}: status ${status} is non-retryable – not retrying`
          );
          const err = new Error(
            `${label} failed (non-retryable ${status}): ${body}`
          );
          err.nonRetryable = true;
          err.brevoStatus = status;
          err.brevoBody = body;
          throw err;
        }

        if (attempt === maxRetries) {
          const err = new Error(
            `${label} failed after ${maxRetries} attempts (status ${status}): ${body}`
          );
          err.brevoStatus = status;
          err.brevoBody = body;
          throw err;
        }

        const retryAfterHeader = Number(
          error?.response?.headers?.["retry-after"]
        );
        const waitTime =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(retryAfterHeader * 1000, RETRY_AFTER_CAP_MS)
            : attempt * 3000;

        console.log(`⏳ Waiting ${waitTime / 1000}s before retry...`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
      }
    }
  };

  /* ==========================
     MULTI-PART SENDER

     Sends one logical email as however many Brevo messages its attachments
     need. Sequential, not Promise.all: a part-2 failure must not hide
     part-1's success, and the parts share one quota.
  ========================== */

  const sendEmailSet = async ({ to, subject, html, groups, label }) => {
    const total = Math.max(groups.length, 1);

    for (let i = 0; i < total; i++) {
      const group = groups[i] || [];

      const email = new brevo.SendSmtpEmail();
      email.sender = { name: FROM_NAME, email: FROM_EMAIL };
      email.to = to;
      email.subject =
        total > 1 ? `${subject} (Part ${i + 1} of ${total})` : subject;
      email.htmlContent = partNotice(i + 1, total, group) + html;

      // Brevo rejects an empty attachment array — assign only when non-empty.
      if (group.length > 0) {
        email.attachment = group.map(({ name, content }) => ({ name, content }));
      }

      await sendWithRetry(
        email,
        total > 1 ? `${label} part ${i + 1}/${total}` : label
      );
    }

    return total;
  };

  /* ==========================
     EMAIL CONTENT HELPERS
  ========================== */

  const formatExamName = (examKey) => {
    const examNames = {
      airNavigation:    "Air Navigation",
      meteorology:      "Meteorology",
      airRegulations:   "Air Regulations",
      technicalGeneral: "Technical General",
      technicalSpecific:"Technical Specific",
      compositePaper:   "Composite Paper (Meteorology + Navigation)",
      aviation:         "Aviation Meteorology",
      aviationMet:      "Aviation Meteorology",
      aviationMeteor:   "Aviation Meteorology",
      airLaw:           "Air Regulations",
      naviation:        "Air Navigation",
    };
    if (examNames[examKey]) return examNames[examKey];
    return examKey
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, (s) => s.toUpperCase())
      .trim();
  };

  // Sortie summary
  let sortieSummary = "";
  if (formData.sortieRows && formData.sortieRows.length > 0) {
    let totalDayPIC = 0, totalNightPIC = 0, totalIF = 0;
    let totalNightPICLDG = 0, totalNightPICTO = 0;

    formData.sortieRows.forEach((row) => {
      const hours = parseInt(row.hours) || 0;
      const minutes = parseInt(row.minutes) || 0;
      const totalTime = hours + minutes / 60;

      if (row.typeOfFlight === "Day PIC") totalDayPIC += totalTime;
      if (row.typeOfFlight === "Night PIC") {
        totalNightPIC += totalTime;
        totalNightPICLDG += parseInt(row.ldg) || 0;
        totalNightPICTO  += parseInt(row.to)  || 0;
      }
      if (row.typeOfFlight === "IF") totalIF += totalTime;
    });

    sortieSummary = `
      <div style="background-color: #eff6ff; padding: 15px; border-radius: 8px; margin: 15px 0;">
        <h4 style="color: #1e40af; margin-top: 0;">Last 6 Months Flying Summary</h4>
        <p style="margin: 5px 0;"><strong>Total Day PIC:</strong> ${Math.floor(totalDayPIC)}h ${Math.round((totalDayPIC % 1) * 60)}m</p>
        <p style="margin: 5px 0;"><strong>Total Night PIC:</strong> ${Math.floor(totalNightPIC)}h ${Math.round((totalNightPIC % 1) * 60)}m</p>
        <p style="margin: 5px 0;"><strong>Total Night LDG:</strong> ${totalNightPICLDG}</p>
        <p style="margin: 5px 0;"><strong>Total Night TO:</strong> ${totalNightPICTO}</p>
        <p style="margin: 5px 0;"><strong>Total IF:</strong> ${Math.floor(totalIF)}h ${Math.round((totalIF % 1) * 60)}m</p>
      </div>
    `;
  }

  // DGCA exams list
  let dgcaExamsList = "";
  if (formData.dgcaExamDetails && formData.dgcaExamDetails.length > 0) {
    dgcaExamsList = `
      <div style="background-color: #f0fdf4; padding: 15px; border-radius: 8px; margin: 15px 0;">
        <h4 style="color: #166534; margin-top: 0;">DGCA Exams Cleared</h4>
        <ul style="margin: 10px 0; padding-left: 20px;">
          ${formData.dgcaExamDetails
            .map((exam) => {
              const examName = formatExamName(exam.exam);
              let statusBadge = "";
              if (exam.validity === "Expired") {
                statusBadge = '<span style="color: #dc2626; font-weight: bold;">❌ EXPIRED</span>';
              } else if (exam.validity === "SPL Exam Required") {
                statusBadge = '<span style="color: #f59e0b; font-weight: bold;">⚠️ SPL EXAM REQUIRED</span>';
              } else {
                statusBadge = `<span style="color: #059669;">✅ Valid until ${exam.validity}</span>`;
              }
              return `
                <li>
                  <strong>${examName}:</strong>
                  Result Date: ${exam.resultDate || "N/A"}<br>
                  Status: ${statusBadge}
                </li>
              `;
            })
            .join("")}
        </ul>
      </div>
    `;
  }

  /* ==========================
     ADMIN EMAIL
  ========================== */

  const adminSubject = `New Conversion & Recency Application – ${formData.fullName}`;
  const adminHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #2563eb; border-bottom: 2px solid #2563eb; padding-bottom: 10px;">
        New Conversion & Recency Application Received
      </h2>

      ${oversizeNotice(adminSkipped)}

      <div style="background-color: #fef9c3; border-left: 4px solid #f59e0b; padding: 12px 15px; border-radius: 4px; margin-bottom: 20px;">
        <p style="margin: 0; color: #92400e; font-size: 14px;">
          📎 <strong>Attachments for this application:</strong><br>
          ${adminAttachments.length > 0
            ? adminAttachments
                .map((a, i) => `&nbsp;&nbsp;${i + 1}. <strong>${a.name}</strong>`)
                .join("<br>")
            : "&nbsp;&nbsp;<em>(None — see the warning above)</em>"
          }
          ${adminGroups.length > 1
            ? `<br><br>Delivered across <strong>${adminGroups.length} emails</strong> because of the total size.`
            : ""
          }
          ${driveFolderUrl
            ? `<br><br>☁️ Google Drive folder: <a href="${driveFolderUrl}">${driveFolderUrl}</a>`
            : ""
          }
        </p>
      </div>

      <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: #1f2937; margin-top: 0;">Student Information</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Full Name:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.fullName}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Age:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.age}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Gender:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.gender}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Mobile:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.mobile}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;"><strong>Email:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #d1d5db;">${formData.email}</td>
          </tr>
        </table>
      </div>

      <div style="background-color: #fef3c7; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: #92400e; margin-top: 0;">License Details</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Contracting State:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.contractingState}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>License Validity:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.licenseValidity || "N/A"}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>License Endorsement:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.licenseEndorsement}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Total SE Hours:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.totalSEHours}:${formData.totalSEMinutes}</td>
          </tr>
          ${formData.licenseEndorsement === "SE ME IR" ? `
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Total ME Hours:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.totalMEHours}:${formData.totalMEMinutes}</td>
          </tr>
          ` : ""}
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Total Hours:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.totalHours}</td>
          </tr>
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;"><strong>Aircraft Types:</strong></td>
            <td style="padding: 8px; border-bottom: 1px solid #fde68a;">${formData.aircraftTypes}</td>
          </tr>
          <tr>
            <td style="padding: 8px;"><strong>Last Flight Date:</strong></td>
            <td style="padding: 8px;">${formData.lastFlightDate || "N/A"}</td>
          </tr>
        </table>
      </div>

      ${sortieSummary}

      ${formData.last6MonthsAvailable === "Yes" ? `
      <div style="background-color: #f0f9ff; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: #075985; margin-top: 0;">IR Check & Signal Reception</h3>
        <p style="margin: 5px 0;"><strong>IR Check Aircraft:</strong> ${formData.irCheckAircraft || "N/A"}</p>
        <p style="margin: 5px 0;"><strong>IR Check Date:</strong> ${formData.irCheckDate || "N/A"}</p>
        <p style="margin: 5px 0;"><strong>IR Check Validity:</strong> ${formData.irCheckValidity || "N/A"}</p>
        ${formData.signalReception === "Yes" ? `
        <p style="margin: 5px 0;"><strong>Signal Reception Date:</strong> ${formData.signalReceptionDate || "N/A"}</p>
        <p style="margin: 5px 0;"><strong>Signal Reception Validity:</strong> ${formData.signalReceptionValidity || "N/A"}</p>
        ` : ""}
      </div>
      ` : ""}

      <div style="background-color: #fdf4ff; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: #701a75; margin-top: 0;">PIC Experience</h3>
        <p style="margin: 5px 0;"><strong>Total PIC Experience:</strong> ${formData.totalPICExperience} hours</p>
        <p style="margin: 5px 0;"><strong>Total PIC Cross Country:</strong> ${formData.totalPICCrossCountry} hours</p>
        <p style="margin: 5px 0;"><strong>Total Instrument Time:</strong> ${formData.totalInstrumentTime} hours</p>
      </div>

      ${dgcaExamsList}

      <div style="background-color: #ecfdf5; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: #065f46; margin-top: 0;">Medical & Additional Info</h3>
        <p style="margin: 5px 0;"><strong>Medical Validity:</strong> ${formData.medicalValidity || "N/A"}</p>
        <p style="margin: 5px 0;"><strong>RTR Validity:</strong> ${formData.rtrValidity || "N/A"}</p>
        <p style="margin: 5px 0;"><strong>Police Verification Date:</strong> ${formData.policeVerificationDate || "N/A"}</p>
        <p style="margin: 5px 0;"><strong>Name Change Processed:</strong> ${formData.nameChangeProcessed || "No"}</p>
      </div>

      <p style="color: #6b7280; margin: 15px 0;">
        <strong>Submitted:</strong> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
      </p>

      ${formData.hearAboutUs ? `
      <p style="color: #6b7280; margin: 5px 0;">
        <strong>How they heard about us:</strong> ${formData.hearAboutUs}
      </p>
      ` : ""}

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">
      <p style="color: #6b7280; font-size: 12px;">
        This is an automated notification from the SkyPro Aviation Conversion & Recency system.
      </p>
    </div>
  `;

  /* ==========================
     STUDENT CONFIRMATION EMAIL
  ========================== */

  const studentSubject =
    "Conversion & Recency Application Received – SkyPro Aviation";
  const studentHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="text-align: center; margin-bottom: 30px;">
        <h1 style="color: #2563eb; margin: 0;">SkyPro Aviation</h1>
        <p style="color: #6b7280; margin: 5px 0;">Excellence in Aviation Training</p>
      </div>

      <div style="background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); color: white; padding: 20px; border-radius: 8px; margin-bottom: 30px;">
        <h2 style="margin: 0 0 10px 0;">Application Received Successfully! ✓</h2>
        <p style="margin: 0; opacity: 0.9;">Thank you for choosing SkyPro Aviation</p>
      </div>

      <p style="font-size: 16px; line-height: 1.6;">Dear <strong>${formData.fullName}</strong>,</p>

      ${oversizeNotice(studentSkipped)}

      <p style="font-size: 15px; line-height: 1.6; color: #374151;">
        We are pleased to confirm that your <strong>Conversion & Recency</strong> application
        has been successfully received and is now being processed by our training team.
      </p>

      <div style="background-color: #fef3c7; border-left: 4px solid #f59e0b; padding: 15px; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 0; color: #92400e;">
          <strong>⏳ Next Steps:</strong><br>
          Our training team will review your application and flying experience. We will contact you within
          2-3 business days to discuss your training schedule and requirements.
        </p>
      </div>

      <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: #1f2937; margin-top: 0;">Your Application Summary</h3>
        <p style="margin: 5px 0;"><strong>License Type:</strong> ${formData.licenseEndorsement}</p>
        <p style="margin: 5px 0;"><strong>Contracting State:</strong> ${formData.contractingState}</p>
        <p style="margin: 5px 0;"><strong>Total Hours:</strong> ${formData.totalHours}</p>
        <p style="margin: 5px 0;"><strong>Submitted:</strong> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
      </div>

      <div style="background-color: #dbeafe; border-left: 4px solid #2563eb; padding: 15px; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 0; color: #1e40af;">
          <strong>📋 Important:</strong><br>
          Please keep your foreign license and all required documents ready. Our team may request
          additional information during the review process.
        </p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #6b7280;">
        📎 A copy of your complete application form and submitted documents is attached to this email for your records.
      </p>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">

      <div style="text-align: center; color: #6b7280; font-size: 14px;">
        <p style="margin: 5px 0;"><strong>Best Regards,</strong></p>
        <p style="margin: 5px 0;"><strong>SkyPro Aviation Training Team</strong></p>
        <p style="margin: 5px 0;">📧 ${ADMIN_EMAIL}</p>
        <p style="margin: 5px 0;">📞 +91 8955804726</p>
        <p style="margin: 5px 0;">
          💬 <a href="wa.link/nvj9u8"
              target="_blank"
              style="color:#25D366; text-decoration:none; font-weight:500;">
              Connect with us on WhatsApp
            </a>
        </p>
        <p style="margin: 15px 0 5px 0; font-size: 12px; color: #9ca3af;">
          This is an automated confirmation email. Please do not reply to this message.
        </p>
      </div>
    </div>
  `;

  /* ==========================
     SEND — admin first, then student, independently.

     This used to be one Promise.all: either rejection rejected the whole
     call, which processJob treated as fatal, so a Brevo 400 destroyed the
     application before it had been persisted anywhere. Each recipient is
     now sent and caught on its own, and THIS FUNCTION NEVER THROWS — the
     outcome is returned and recorded in Sheet column CK instead.

     Admin goes first deliberately: it is the delivery that matters most,
     and it must not be held up by a bad student address.
  ========================== */

  console.log("🚀 Sending emails via Brevo API...");
  console.log(
    `   Admin: ${adminAttachments.length} attachment(s) across ${Math.max(adminGroups.length, 1)} email(s)` +
      (sendAdmin ? "" : " [already sent on an earlier attempt – skipping]")
  );
  console.log(
    `   Student: ${studentAttachments.length} attachment(s) across ${Math.max(studentGroups.length, 1)} email(s)` +
      (sendStudent ? "" : " [already sent on an earlier attempt – skipping]")
  );

  const outcome = {
    adminStatus: "OK",
    studentStatus: "OK",
    adminParts: 0,
    studentParts: 0,
    adminSent: false,
    studentSent: false,
    // True when this recipient was skipped because an earlier attempt
    // already delivered it. The caller must then keep the status it
    // recorded then, not overwrite it with this attempt's placeholder.
    adminSkipped: false,
    studentSkipped: false,
    skippedAttachments: [],
    brevoAttempts: 0,
    brevoSent: 0,
    errors: [],
  };

  const describeFailure = (err) =>
    `FAILED: ${err.brevoStatus ?? "no-status"} ${err.brevoBody ?? err.message}`;

  if (sendAdmin) {
    try {
      outcome.adminParts = await sendEmailSet({
        to: [{ email: ADMIN_EMAIL }],
        subject: adminSubject,
        html: adminHtml,
        groups: adminGroups,
        label: "Admin Email",
      });
      outcome.adminSent = true;
      outcome.adminStatus =
        outcome.adminParts > 1 ? `Sent in ${outcome.adminParts} parts` : "OK";
    } catch (err) {
      outcome.adminStatus = describeFailure(err);
      outcome.errors.push({ which: "admin", error: err });
      console.error(`❌ Admin email NOT delivered: ${outcome.adminStatus}`);
    }
  } else {
    outcome.adminStatus = "OK";
    outcome.adminSent = true;
    outcome.adminSkipped = true;
  }

  if (sendStudent) {
    try {
      outcome.studentParts = await sendEmailSet({
        to: [{ email: formData.email, name: formData.fullName }],
        subject: studentSubject,
        html: studentHtml,
        groups: studentGroups,
        label: "Student Confirmation",
      });
      outcome.studentSent = true;
      outcome.studentStatus =
        outcome.studentParts > 1
          ? `Sent in ${outcome.studentParts} parts`
          : "OK";
    } catch (err) {
      outcome.studentStatus = describeFailure(err);
      outcome.errors.push({ which: "student", error: err });
      console.error(`❌ Student email NOT delivered: ${outcome.studentStatus}`);
    }
  } else {
    outcome.studentStatus = "OK";
    outcome.studentSent = true;
    outcome.studentSkipped = true;
  }

  outcome.skippedAttachments = [...skippedAttachments];
  outcome.brevoAttempts = brevoAttempts;
  outcome.brevoSent = brevoSent;

  console.log(
    `📧 Brevo usage this send: ${brevoSent} email(s) accepted / ${brevoAttempts} API call(s) made`
  );

  if (outcome.errors.length === 0) {
    console.log("✅ All emails sent successfully via Brevo API!");
  } else {
    console.error(
      `⚠️  Email step completed with ${outcome.errors.length} failure(s) — ` +
        `the job continues; the outcome is recorded on the Sheet.`
    );
  }

  return outcome;
}

module.exports = sendAdminEmail;