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
   ✅ SAFE ATTACHMENT BUILDER
   Brevo limit: 20MB total
   Skip file if too large — log warning instead of failing
========================== */

const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024; // 20MB in bytes

// Populated by buildAttachment when an attachment is dropped for being over
// the Brevo ceiling, and returned to the caller so the skip is recorded on
// the Sheet rather than being visible only in the logs. Reset per send.
let skippedAttachments = [];

function buildAttachment(filePath, fileName) {
  if (!filePath || !fs.existsSync(filePath)) {
    console.log(`ℹ️  Attachment skipped (not found): ${fileName}`);
    return null;
  }

  const buf = fs.readFileSync(filePath);

  if (buf.length > MAX_ATTACHMENT_SIZE) {
    const sizeMb = `${(buf.length / 1024 / 1024).toFixed(1)}MB`;
    console.error(
      `⚠️  Attachment too large – skipped: ${fileName} (${sizeMb} > ${MAX_ATTACHMENT_SIZE / 1024 / 1024}MB limit)`
    );
    skippedAttachments.push({ name: fileName, size: sizeMb });
    return null;
  }

  console.log(
    `📎 Attachment ready: ${fileName} (${(buf.length / 1024 / 1024).toFixed(2)}MB)`
  );

  return {
    name: fileName,
    content: buf.toString("base64"),
  };
}

/* ==========================
   MAIN EMAIL FUNCTION
========================== */

async function sendAdminEmail({ formData, pdfPath, uploadedFiles = [] }) {
  await verifyConnection();
  const client = createBrevoClient();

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

  /* ── Parse pdfPath ── */
  let formPdfPath = null;
  let docsPdfPath = null;
  let mergedPdfPath = null;

  if (pdfPath && typeof pdfPath === "object") {
    formPdfPath   = pdfPath.formPdfPath;
    docsPdfPath   = pdfPath.docsPdfPath;
    mergedPdfPath = pdfPath.mergedPdfPath;
  } else if (pdfPath && typeof pdfPath === "string") {
    formPdfPath   = pdfPath;
    mergedPdfPath = pdfPath;
  }

  /* ── Admin attachments ──
     1. Form-only PDF  (always)
     2. Docs-only PDF  (only if student uploaded files)
  ─────────────────────────── */
  skippedAttachments = [];

  const adminAttachments = [];

  const att1 = buildAttachment(formPdfPath, `${safeName}-Admission-Form.pdf`);
  if (att1) {
    adminAttachments.push(att1);
    console.log("📎 Admin attachment 1: Form-only PDF");
  }

  const att2 = buildAttachment(docsPdfPath, `${safeName}-Supporting-Documents.pdf`);
  if (att2) {
    adminAttachments.push(att2);
    console.log("📎 Admin attachment 2: Docs-only PDF");
  } else {
    console.log("ℹ️  No uploaded documents — admin receives form only");
  }

  // Anything dropped so far belongs to the admin email; anything dropped
  // after this point belongs to the student's.
  const adminSkipped = [...skippedAttachments];
  const skippedBeforeStudent = skippedAttachments.length;

  /* ── Student attachment ──
     Merged PDF: form + all documents
  ─────────────────────────── */
  const studentAttachments = [];

  const attStudent = buildAttachment(mergedPdfPath, `${safeName}-Conversion-Recency-Form.pdf`);
  if (attStudent) {
    studentAttachments.push(attStudent);
    console.log("📎 Student attachment: Merged PDF (form + documents)");
  }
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
          The file exceeded the ${MAX_ATTACHMENT_SIZE / 1024 / 1024}MB email attachment limit and could not be sent.
          Please contact support to obtain a copy.
        </p>
      </div>
    `;

  /* ==========================
     RETRY HELPER
  ========================== */

  const sendWithRetry = async (emailData, label, maxRetries = 3) => {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`📤 Sending ${label} (Attempt ${attempt}/${maxRetries})...`);
        const result = await client.sendTransacEmail(emailData);
        console.log(`✅ ${label} sent successfully | Message ID: ${result.messageId}`);
        return result;
      } catch (error) {
        console.error(`❌ ${label} Attempt ${attempt} failed:`, error.message);
        if (attempt === maxRetries) {
          throw new Error(`${label} failed after ${maxRetries} attempts: ${error.message}`);
        }
        const waitTime = attempt * 3000;
        console.log(`⏳ Waiting ${waitTime / 1000}s before retry...`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
      }
    }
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

  const adminEmail = new brevo.SendSmtpEmail();
  adminEmail.sender = { name: FROM_NAME, email: FROM_EMAIL };
  adminEmail.to = [{ email: ADMIN_EMAIL }];
  adminEmail.subject = `New Conversion & Recency Application – ${formData.fullName}`;
  adminEmail.htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #2563eb; border-bottom: 2px solid #2563eb; padding-bottom: 10px;">
        New Conversion & Recency Application Received
      </h2>

      ${oversizeNotice(adminSkipped)}

      <div style="background-color: #fef9c3; border-left: 4px solid #f59e0b; padding: 12px 15px; border-radius: 4px; margin-bottom: 20px;">
        <p style="margin: 0; color: #92400e; font-size: 14px;">
          📎 <strong>Attachments in this email:</strong><br>
          &nbsp;&nbsp;1. <strong>${safeName}-Admission-Form.pdf</strong> — Filled admission form<br>
          ${adminAttachments.length > 1
            ? `&nbsp;&nbsp;2. <strong>${safeName}-Supporting-Documents.pdf</strong> — Student's uploaded documents`
            : "&nbsp;&nbsp;<em>(No separate documents uploaded by student)</em>"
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
  adminEmail.attachment = adminAttachments;

  /* ==========================
     STUDENT CONFIRMATION EMAIL
  ========================== */

  const studentEmail = new brevo.SendSmtpEmail();
  studentEmail.sender = { name: FROM_NAME, email: FROM_EMAIL };
  studentEmail.to = [{ email: formData.email, name: formData.fullName }];
  studentEmail.subject = "Conversion & Recency Application Received – SkyPro Aviation";
  studentEmail.htmlContent = `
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
  studentEmail.attachment = studentAttachments;

  /* ==========================
     SEND BOTH EMAILS IN PARALLEL
  ========================== */

  console.log("🚀 Sending emails via Brevo API...");
  console.log(`   Admin will receive ${adminAttachments.length} attachment(s)`);
  console.log(`   Student will receive ${studentAttachments.length} attachment(s)`);

  try {
    await Promise.all([
      sendWithRetry(adminEmail, "Admin Email"),
      sendWithRetry(studentEmail, "Student Confirmation"),
    ]);
    console.log("✅ All emails sent successfully via Brevo API!");
  } catch (error) {
    console.error("❌ Email sending failed:", error);
    throw error;
  }

  // Surfaced to queueService so an oversized, undelivered attachment is
  // recorded on the Sheet instead of only in the logs.
  return { skippedAttachments: [...skippedAttachments] };
}

module.exports = sendAdminEmail;