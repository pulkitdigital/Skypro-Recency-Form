const generatePDF = require("./services/pdfGenerator");

// ========================================
// TEST CASE 1: COMPLETE DATA
// ========================================
const completeTestData = {
  fullName: "Rishabh sfsdf",
  age: "24",
  gender: "Male",
  nationality: "Indian National",          // NEW — Section 1, after Gender
  mobile: "9158466877",
  email: "rishabhgolabha16@gmail.com",
  passportSize: "Attached",
  foreignLicense: "Attached",
  contractingState: "India",
  licenseValidity: "Lifetime",
  licenseEndorsement: "SE ME IR",
  totalSEHours: 185,
  totalSEMinutes: 0,
  totalMEHours: 15,
  totalMEMinutes: 0,
  totalHours: "200:00",
  aircraftTypes: "C172, PA34, A320",
  lastFlightDate: "18/01/2024",
  last6MonthsAvailable: "No",
  sortieRows: [],
  commercialCheckride: "Other Than C172",
  c172CheckrideDate: "",

  // PIC Experience — split HH:MM fields (new format)
  totalPICExperienceHours: 100,
  totalPICExperienceMinutes: 0,
  totalPICStatement: "Attached",
  pic100XC: "Attached",
  pic300XCStatement: "45 hours",
  totalPICCrossCountryHours: 45,
  totalPICCrossCountryMinutes: 0,
  totalPICXCStatement: "Attached",

  // Instrument time — split fields (new format)
  instrumentActualHours: 15,
  instrumentActualMinutes: 30,
  instrumentSimulatorHours: 4,
  instrumentSimulatorMinutes: 30,
  totalInstrumentTime: "20:00", // auto-calculated string
  instrumentTimeStatement: "Attached",

  medicalValidity: "29/12/2026",
  dgcaClass1Medical: "Attached",
  dgcaExamDetails: [
    {
      exam: "airNavigation",
      resultDate: "20/05/2025",
      validity: "04/04/2025",
      proof: "Attached",
    },
    {
      exam: "airRegulations",
      resultDate: "21/05/2025",
      validity: "22/04/2025",
      proof: "Attached",
    },
    {
      exam: "meteorology",
      resultDate: "07/01/2025",
      validity: "08/07/2025",
      proof: "Attached",
    },
    {
      exam: "technicalGeneral",
      resultDate: "88/01/2025",
      validity: "09/03/2025",
      proof: "Attached",
    },
    {
      exam: "technicalSpecific",
      resultDate: "08/01/2025",
      validity: "09/03/2025",
      aircraft: "C172",
      proof: "Attached",
    },
  ],
  rtrValidity: "10/05/2082",
  frtolCertificate: "Attached",
  policeVerificationDate: "01/05/2025",
  policeVerification: "Attached",

  // SPL (new field)
  hasSPL: "Yes",
  splIssueDate: "15/03/2023",
  splValidity: "14/03/2025",

  splMarksheet: "Attached",
  _12thMarksheet: "Attached",
  nameChangeProcessed: "No",
  hearAboutUs: "Bhagavan rai recommend kara",

  // NEW — long remark, deliberately ~1400 chars to exercise the wrap/page-break path
  additionalRemarks:
    "I would like to bring to your attention that my previous flying training was conducted in the United States under FAA Part 141, and my logbook entries follow the FAA format rather than the DGCA format. I have prepared a separate reconciliation statement mapping my FAA hours to the DGCA categories, which I can provide on request if the admissions team requires it for verification. " +
    "Additionally, my DGCA Class-1 medical was renewed recently and the updated certificate reflects a change in my corrective lens prescription. The examining doctor has noted this on the assessment and confirmed there is no restriction on my licence. " +
    "Regarding scheduling, I am currently based in Pune and would prefer to begin training in the first two weeks of the month if possible, as I have a prior commitment during the last week. I am flexible on the exact start date and can travel at short notice if a slot opens earlier. " +
    "I have also completed my RTR(A) and hold a valid FRTOL. My police verification was processed through the Pune Commissionerate and the certificate is attached. If any additional documentation is required for the conversion process, please let me know at the earliest and I will arrange it promptly. Thank you for considering my application.",

  selfDeclaration:
    "I hereby declare that all information provided in this application form is true and accurate...",
  declaration:
    "I confirm that all information provided above is true and correct to the best of my knowledge.",
};

// ========================================
// TEST CASE 2: EMPTY OPTIONAL FIELDS
// Confirms the remarks section is skipped entirely when blank,
// and that a Foreign National value renders correctly.
// ========================================
const minimalTestData = {
  ...completeTestData,
  fullName: "Minimal Test Case",
  nationality: "Foreign National",
  additionalRemarks: "", // must NOT render a section header
  hearAboutUs: "",
};

// ========================================
// RUN TESTS
// ========================================
(async () => {
  console.log("🚀 Starting PDF Generation Tests...\n");

  try {
    /* ---------- Test 1: Complete data ---------- */
    console.log("📝 Test 1: Complete data (long remarks)…");
    const result = await generatePDF(completeTestData, []);

    console.log("✅ Form-only PDF  :", result.formPdfPath);
    console.log("✅ Merged PDF     :", result.mergedPdfPath);
    if (result.skippedFiles?.length) {
      console.log("⚠️  Skipped files  :", result.skippedFiles.join(", "));
    }
    console.log("");

    /* ---------- Test 2: Blank optional fields ---------- */
    console.log("📝 Test 2: Foreign National, blank remarks…");
    const result2 = await generatePDF(minimalTestData, []);

    console.log("✅ Form-only PDF  :", result2.formPdfPath);
    console.log("✅ Merged PDF     :", result2.mergedPdfPath);
    console.log("");

    console.log("🎉 All tests completed successfully!\n");
    console.log("📋 Manual checks — open both PDFs and confirm:");
    console.log("   □ Section 1 shows 'Nationality: Indian National' after Gender");
    console.log("   □ Test 2 shows 'Nationality: Foreign National'");
    console.log("   □ Section 1 does not straddle a page break");
    console.log("   □ Remarks section renders with a header bar, matching other sections");
    console.log("   □ Full remarks text is visible — no clipping, no overlap with the footer");
    console.log("   □ If remarks span two pages, the second page has its header/footer");
    console.log("   □ Test 2 has NO remarks section at all (not an empty header bar)");
    console.log("   □ Declaration blocks still render correctly after the new section");
  } catch (error) {
    console.error("❌ Test failed:", error.message);
    console.error(error);
    process.exit(1);
  }
})();