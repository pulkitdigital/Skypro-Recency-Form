import { useState, useEffect, useRef } from "react";
import axios from "axios";
import imageCompression from "browser-image-compression";
import ReCAPTCHA from "react-google-recaptcha";
import FormHeader from "./FormHeader";
import ThankYouPopup from "./ThankYouPopup";

// §4.7: fields that get client-side compressed before upload. maxWidthOrHeight
// is intentionally left undefined so the 413x531 / 300x150 dimension
// contracts (validated below) are never altered by compression.
const IMAGE_COMPRESS_FIELDS = ["passportPhoto", "studentSignature", "finalSignature"];

// Student-facing names for the file fields, so validation messages read as
// document names rather than internal state keys. dgcaExam_* is handled
// dynamically via formatExamName().
const FIELD_LABELS = {
  passportPhoto: "Passport Size Photo",
  foreignLicense: "Foreign License",
  studentSignature: "Student Signature",
  finalSignature: "Final Signature",
  pic100Statement: "100 hrs PIC Statement",
  crossCountry300Statement: "300 nm Cross Country Statement",
  picCrossCountryStatement: "Total PIC Cross-country Statement",
  instrumentTimeStatement: "Total Instrument Time Statement",
  medicalAssessment: "DGCA Class-1 Medical Assessment",
  rtrCertificate: "RTR Certificate",
  frtolCertificate: "FRTOL",
  policeVerification: "Police Verification",
  marksheet10: "10th Marksheet",
  marksheet12: "12th Marksheet",
  ca40IR: "CA-40 IR Performa",
  signalReceptionTest: "Signal Reception Test",
  c172CheckrideStatement: "C172 Checkride Statement",
  c172FlightReview: "C172 Flight Review",
  splDocument: "Student Pilot License (SPL)",
  nameChangeCertificate: "Name Change Certificate",
};

export default function ConversionRecencyForm() {
  const STORAGE_KEY = "conversionFormData";
  const STORAGE_EXPIRY = 8 * 60 * 60 * 1000; // §4.11: 2h -> 8h

  const initialState = {
    fullName: "",
    dob: "",
    age: "",
    gender: "",
    nationality: "",
    mobile: "",
    email: "",
    contractingState: "",
    licenseValidity: "",
    licenseEndorsement: "",
    totalSEHours: "",
    totalSEMinutes: "",
    totalMEHours: "",
    totalMEMinutes: "",
    totalHours: "",
    aircraftTypes: "",
    lastFlightDate: "",
    last6MonthsAvailable: "",
    irCheckGiven: "",
    irCheckAircraft: "",
    irCheckDate: "",
    irCheckValidity: "",
    signalReception: "",
    signalReceptionDate: "",
    signalReceptionValidity: "",
    commercialCheckride: "",
    c172CheckrideDate: "",
    c172PICOption: "",
    // PIC Experience — HH:MM
    totalPICExperienceHours: "",
    totalPICExperienceMinutes: "",
    totalPICCrossCountryHours: "",
    totalPICCrossCountryMinutes: "",
    // Instrument Time — split
    instrumentActualHours: "",
    instrumentActualMinutes: "",
    instrumentSimulatorHours: "",
    instrumentSimulatorMinutes: "",
    totalInstrumentTime: "",
    medicalValidity: "",
    dgcaExams: {
      airNavigation: false,
      meteorology: false,
      airRegulations: false,
      technicalGeneral: false,
      technicalSpecific: false,
      compositePaper: false,
    },
    rtrValidity: "",
    frtolUploaded: false,
    policeVerificationDate: "",
    // SPL
    hasSPL: "",
    splIssueDate: "",
    splValidity: "",
    nameChangeProcessed: "",
    hearAboutUs: "",
    additionalRemarks: "",
  };

  const [form, setForm] = useState(initialState);
  const [files, setFiles] = useState({});
  // §4.7: background per-file upload state.
  // uploadedFiles: fieldName -> { fileId, mimetype, originalname } (uploaded to the server already)
  // uploadStatus:  fieldName -> "uploading" | "uploaded" | "failed"
  // uploadProgress: fieldName -> 0-100
  const [uploadedFiles, setUploadedFiles] = useState({});
  const [uploadStatus, setUploadStatus] = useState({});
  const [uploadProgress, setUploadProgress] = useState({});
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [fileErrors, setFileErrors] = useState({});
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);
  const [declarationAccepted, setDeclarationAccepted] = useState(false);
  const [sortieRows, setSortieRows] = useState([
    {
      id: 1,
      aircraft: "",
      category: "",
      typeOfFlight: "",
      ldg: "",
      to: "",
      hours: "",
      minutes: "",
      dateFlown: "",
      validity: "",
    },
  ]);
  const [dgcaExamDetails, setDgcaExamDetails] = useState([]);
 const [recaptchaToken, setRecaptchaToken] = useState(null);
  const [showThankYouPopup, setShowThankYouPopup] = useState(false);
  const formRef = useRef(null);
  // A1: every file input registers itself here under its own field name, so a
  // validation failure can scroll to the field that actually failed. The old
  // approach queried for the first ".border-red-400/.text-red-600/.bg-red-50"
  // in the document, which is whichever element happens to come first in DOM
  // order — not necessarily the offending one.
  const fileFieldRefs = useRef({});
  // A1: non-file targets that custom validation can name.
  const disclaimerRef = useRef(null);
  const declarationRef = useRef(null);
  const recaptchaRef = useRef(null);
  // A3: the status banner at the top of the form.
  const statusRef = useRef(null);

  const registerFileField = (field) => (el) => {
    if (el) fileFieldRefs.current[field] = el;
    else delete fileFieldRefs.current[field];
  };

  const saveToLocalStorage = () => {
    try {
      const dataToSave = {
        timestamp: Date.now(),
        formData: form,
        sortieRows,
        dgcaExamDetails,
        disclaimerAccepted,
        declarationAccepted,
        // §4.11: persist the uploaded-file map (fileId/mimetype/originalname
        // only — plain serializable data) so a refresh doesn't force
        // re-uploading files already sitting on the server.
        uploadedFiles,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(dataToSave));
    } catch (error) {
      console.error("❌ LocalStorage save failed:", error);
    }
  };

  const loadFromLocalStorage = () => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return null;

      const data = JSON.parse(saved);
      const now = Date.now();

      if (now - data.timestamp > STORAGE_EXPIRY) {
        localStorage.removeItem(STORAGE_KEY);
        console.log("⏰ Saved data expired (8 hours)");
        return null;
      }

      return data;
    } catch (error) {
      console.error("❌ LocalStorage load failed:", error);
      return null;
    }
  };

  const clearLocalStorage = () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
      console.log("🗑️ LocalStorage cleared");
    } catch (error) {
      console.error("❌ LocalStorage clear failed:", error);
    }
  };

  const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
  const RECAPTCHA_SITE_KEY = import.meta.env.VITE_RECAPTCHA_SITE_KEY;

  // Helper function to convert DD/MM/YYYY to YYYY-MM-DD for date input
  const formatDateForInput = (ddmmyyyy) => {
    if (!ddmmyyyy || ddmmyyyy.length !== 10) return "";
    const [day, month, year] = ddmmyyyy.split("/");
    return `${year}-${month}-${day}`;
  };

  const formatExamName = (examKey) => {
    const examNames = {
      airNavigation: "Air Navigation",
      meteorology: "Meteorology",
      airRegulations: "Air Regulations",
      technicalGeneral: "Technical General",
      technicalSpecific: "Technical Specific",
      compositePaper: "Composite Paper (Meteorology + Navigation)",
    };
    return examNames[examKey] || examKey;
  };

  // Map a file field name to its student-facing document name.
  const fieldLabel = (field) => {
    if (field.startsWith("dgcaExam_")) {
      return `${formatExamName(field.slice("dgcaExam_".length))} Result`;
    }
    return FIELD_LABELS[field] || field;
  };

  // Helper function to convert YYYY-MM-DD to DD/MM/YYYY
  const formatDateForDisplay = (yyyymmdd) => {
    if (!yyyymmdd) return "";
    const [year, month, day] = yyyymmdd.split("-");
    return `${day}/${month}/${year}`;
  };

  // Helper function to convert HH:MM to decimal hours
  const timeToDecimal = (hours, minutes) => {
    const h = parseInt(hours) || 0;
    const m = parseInt(minutes) || 0;
    return h + m / 60;
  };

  // Helper function to convert decimal to HH:MM
  const decimalToTime = (decimal) => {
    const hours = Math.floor(decimal);
    const minutes = Math.round((decimal - hours) * 60);
    return { hours, minutes };
  };

  // Calculate age from DOB
  const calculateAge = (dob) => {
    if (!dob) return "";
    const today = new Date();
    const birthDate = new Date(dob);
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();

    if (
      monthDiff < 0 ||
      (monthDiff === 0 && today.getDate() < birthDate.getDate())
    ) {
      age--;
    }

    return age;
  };
  useEffect(() => {
    const savedData = loadFromLocalStorage();
    if (savedData) {
      setForm(savedData.formData);
      setSortieRows(savedData.sortieRows);
      setDgcaExamDetails(savedData.dgcaExamDetails);
      setDisclaimerAccepted(savedData.disclaimerAccepted);
      setDeclarationAccepted(savedData.declarationAccepted);

      // §4.11: restore already-uploaded files so the student doesn't have
      // to re-upload after a refresh. There's no local File object to show
      // a filename for, but the field renders as "✓ Uploaded" from
      // uploadedFiles[field].originalname.
      const restoredUploads = savedData.uploadedFiles || {};
      setUploadedFiles(restoredUploads);
      setUploadStatus(
        Object.fromEntries(
          Object.keys(restoredUploads).map((field) => [field, "uploaded"]),
        ),
      );

      console.log("✅ Form data restored from localStorage");
    }
  }, []);
  useEffect(() => {
    const timeoutId = setTimeout(() => {
      saveToLocalStorage();
    }, 500); // Save after 500ms of inactivity

    return () => clearTimeout(timeoutId);
  }, [
    form,
    sortieRows,
    dgcaExamDetails,
    disclaimerAccepted,
    declarationAccepted,
    uploadedFiles,
  ]);

  // Calculate total hours automatically
  useEffect(() => {
    const seHours = parseInt(form.totalSEHours) || 0;
    const seMinutes = parseInt(form.totalSEMinutes) || 0;
    const meHours = parseInt(form.totalMEHours) || 0;
    const meMinutes = parseInt(form.totalMEMinutes) || 0;

    const seTotalDecimal = timeToDecimal(seHours, seMinutes);
    const meTotalDecimal = timeToDecimal(meHours, meMinutes);
    const totalDecimal = seTotalDecimal + meTotalDecimal;

    const { hours, minutes } = decimalToTime(totalDecimal);
    setForm((prev) => ({
      ...prev,
      totalHours: `${hours}:${minutes.toString().padStart(2, "0")}`,
    }));
  }, [
    form.totalSEHours,
    form.totalSEMinutes,
    form.totalMEHours,
    form.totalMEMinutes,
  ]);
  // Auto-calc Instrument Time total
  useEffect(() => {
    const actualH = parseInt(form.instrumentActualHours) || 0;
    const actualM = parseInt(form.instrumentActualMinutes) || 0;
    const simH = parseInt(form.instrumentSimulatorHours) || 0;
    const simM = parseInt(form.instrumentSimulatorMinutes) || 0;
    const total = timeToDecimal(actualH, actualM) + timeToDecimal(simH, simM);
    const { hours, minutes } = decimalToTime(total);
    setForm((prev) => ({
      ...prev,
      totalInstrumentTime: `${hours}:${minutes.toString().padStart(2, "0")}`,
    }));
  }, [
    form.instrumentActualHours,
    form.instrumentActualMinutes,
    form.instrumentSimulatorHours,
    form.instrumentSimulatorMinutes,
  ]);

  // Calculate age when DOB changes
  useEffect(() => {
    if (form.dob) {
      const age = calculateAge(form.dob);
      setForm((prev) => ({ ...prev, age: age.toString() }));
    }
  }, [form.dob]);

  // Calculate IR Check validity (6 months from date)
  useEffect(() => {
    if (form.irCheckDate) {
      const checkDate = new Date(form.irCheckDate);
      const validityDate = new Date(checkDate);
      validityDate.setMonth(validityDate.getMonth() + 6);
      validityDate.setDate(validityDate.getDate() - 1);
      const today = new Date();

      if (validityDate < today) {
        setForm((prev) => ({
          ...prev,
          irCheckValidity: "OUT OF RECENCY",
        }));
      } else {
        setForm((prev) => ({
          ...prev,
          irCheckValidity: formatDateForDisplay(
            validityDate.toISOString().split("T")[0],
          ),
        }));
      }
    }
  }, [form.irCheckDate]);

  // Calculate Signal Reception validity (6 months from date)
  useEffect(() => {
    if (form.signalReceptionDate) {
      const checkDate = new Date(form.signalReceptionDate);
      const validityDate = new Date(checkDate);
      validityDate.setMonth(validityDate.getMonth() + 6);
      validityDate.setDate(validityDate.getDate() - 1);
      const today = new Date();

      if (validityDate < today) {
        setForm((prev) => ({
          ...prev,
          signalReceptionValidity: "OUT OF RECENCY",
        }));
      } else {
        setForm((prev) => ({
          ...prev,
          signalReceptionValidity: formatDateForDisplay(
            validityDate.toISOString().split("T")[0],
          ),
        }));
      }
    }
  }, [form.signalReceptionDate]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;

    /* ---------- DGCA EXAMS ---------- */
    if (name.startsWith("dgcaExams.")) {
      const examName = name.split(".")[1];

      setForm((prev) => ({
        ...prev,
        dgcaExams: { ...prev.dgcaExams, [examName]: checked },
      }));

      if (checked) {
        setDgcaExamDetails((prev) => [
          ...prev,
          { exam: examName, resultDate: "", validity: "", aircraft: "" },
        ]);
      } else {
        setDgcaExamDetails((prev) => prev.filter((d) => d.exam !== examName));
      }
      return;
    }

    /* ---------- ALLOW EMPTY ---------- */
    if (value === "") {
      setForm({ ...form, [name]: "" });
      return;
    }

    /* ---------- AGE (2 digits, 18–99) ---------- */
    if (name === "age") {
      // max 2 digits only
      if (!/^\d{1,2}$/.test(value)) return;

      setForm({ ...form, age: value });
      return;
    }

    /* ---------- PIC HOURS (3 digits only) ---------- */
    // if (
    //   name === "totalPICExperience" ||
    //   name === "totalPICCrossCountry" ||
    //   name === "totalInstrumentTime"
    // ) {
    //   if (!/^\d{1,3}$/.test(value)) return;

    //   setForm({ ...form, [name]: value });
    //   return;
    // }

    /* ---------- DEFAULT ---------- */
    // if (name === "totalSEMinutes" || name === "totalMEMinutes") {
    //   if (!/^\d{1,2}$/.test(value) || parseInt(value) > 59) return;
    // }

    /* ---------- MINUTES VALIDATION for all HH:MM pairs ---------- */
    const minuteFields = [
      "totalSEMinutes",
      "totalMEMinutes",
      "totalPICExperienceMinutes",
      "totalPICCrossCountryMinutes",
      "instrumentActualMinutes",
      "instrumentSimulatorMinutes",
    ];
    if (minuteFields.includes(name)) {
      if (!/^\d{1,2}$/.test(value) || parseInt(value) > 59) return;
    }
    setForm({
      ...form,
      [name]: type === "checkbox" ? checked : value,
    });
  };

  const validateImageDimensions = (file, fieldName) => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);

      img.onload = () => {
        URL.revokeObjectURL(url);

        // Passport size photo: 35mm x 45mm at 300 DPI = 413 x 531 pixels (approximate)
        // Signature: 140 x 60 pixels (standard digital signature size)
        if (fieldName === "passportPhoto") {
          if (img.width === 413 && img.height === 531) {
            resolve(true);
          } else {
            reject(
              `Passport photo must be exactly 413 x 531 pixels (35mm x 45mm at 300 DPI). Current: ${img.width} x ${img.height} pixels`,
            );
          }
        } else if (
          fieldName === "studentSignature" ||
          fieldName === "finalSignature"
        ) {
          if (img.width === 300 && img.height === 150) {
            resolve(true);
          } else {
            reject(
              `Signature must be exactly 300 x 150 pixels. Current: ${img.width} x ${img.height} pixels`,
            );
          }
        } else {
          resolve(true);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject("Failed to load image");
      };

      img.src = url;
    });
  };

  // §4.7: compress (images only) then upload a single field's file to
  // POST /api/upload-file in the background. Every setter here uses the
  // functional form — a student can select a second field's file while
  // this one is still in flight, and two overlapping calls must not
  // clobber each other's state (§4.7 warning).
  const uploadFileInBackground = async (fieldName, file) => {
    setUploadStatus((prev) => ({ ...prev, [fieldName]: "uploading" }));
    setUploadProgress((prev) => ({ ...prev, [fieldName]: 0 }));
    setUploadedFiles((prev) => {
      const next = { ...prev };
      delete next[fieldName];
      return next;
    });

    let fileToUpload = file;
    if (IMAGE_COMPRESS_FIELDS.includes(fieldName)) {
      try {
        fileToUpload = await imageCompression(file, {
          maxSizeMB: 0.15,
          initialQuality: 0.85,
          maxWidthOrHeight: undefined,
        });
      } catch (error) {
        console.error(`Compression failed for ${fieldName}, uploading original:`, error);
        fileToUpload = file;
      }
    }

    try {
      const uploadFormData = new FormData();
      uploadFormData.append("file", fileToUpload);

      const res = await axios.post(
        `${API_URL}/api/upload-file`,
        uploadFormData,
        {
          headers: { "Content-Type": "multipart/form-data" },
          onUploadProgress: (evt) => {
            const pct = evt.total ? Math.round((evt.loaded * 100) / evt.total) : 0;
            setUploadProgress((prev) => ({ ...prev, [fieldName]: pct }));
          },
        },
      );

      if (!res.data.success) {
        throw new Error(res.data.error || "Upload failed");
      }

      setUploadedFiles((prev) => ({
        ...prev,
        [fieldName]: {
          fileId: res.data.fileId,
          mimetype: res.data.mimetype,
          originalname: res.data.originalname,
        },
      }));
      setUploadStatus((prev) => ({ ...prev, [fieldName]: "uploaded" }));
    } catch (error) {
      console.error(`Upload failed for ${fieldName}:`, error);
      setUploadStatus((prev) => ({ ...prev, [fieldName]: "failed" }));
    }
  };

  const handleFile = async (e) => {
    const file = e.target.files[0];
    const fieldName = e.target.name;

    setFileErrors((prev) => ({ ...prev, [fieldName]: "" }));

    if (file) {
      // File size validation (2MB max)
      const maxSize = 2 * 1024 * 1024;
      if (file.size > maxSize) {
        const errorMsg = `File size must be less than 2MB. Current size: ${(file.size / 1024 / 1024).toFixed(2)}MB`;
        setFileErrors((prev) => ({ ...prev, [fieldName]: errorMsg }));
        setStatus(`❌ ${errorMsg}`);
        e.target.value = "";
        return;
      }

      // File type validation
      const validTypes = [
        "image/png",
        "image/jpeg",
        "image/jpg",
        "application/pdf",
      ];

      // Only images allowed for photo and signatures
      if (
        fieldName === "passportPhoto" ||
        fieldName === "studentSignature" ||
        fieldName === "finalSignature"
      ) {
        if (!["image/jpeg", "image/jpg"].includes(file.type)) {
          const errorMsg = `Only JPG/JPEG files are allowed for ${fieldName}`;
          setFileErrors((prev) => ({ ...prev, [fieldName]: errorMsg }));
          setStatus(`❌ ${errorMsg}`);
          e.target.value = "";
          return;
        }
      } else {
        // Only PDF for all other documents
        if (file.type !== "application/pdf") {
          const errorMsg = `Only PDF files are allowed for ${fieldName}`;
          setFileErrors((prev) => ({ ...prev, [fieldName]: errorMsg }));
          setStatus(`❌ ${errorMsg}`);
          e.target.value = "";
          return;
        }
      }

      // Dimension validation for images
      if (
        file.type.startsWith("image/") &&
        (fieldName === "passportPhoto" ||
          fieldName === "studentSignature" ||
          fieldName === "finalSignature")
      ) {
        try {
          await validateImageDimensions(file, fieldName);
        } catch (error) {
          setFileErrors((prev) => ({ ...prev, [fieldName]: error }));
          setStatus(`❌ ${error}`);
          e.target.value = "";
          return;
        }
      }

      setFiles((prev) => ({ ...prev, [fieldName]: file }));
      setStatus("");

      // §4.7: upload immediately in the background — don't await, so the
      // student can keep filling the form / selecting the next file while
      // this one uploads.
      uploadFileInBackground(fieldName, file);
    }
  };

  // §4.8: per-field upload status UI — progress bar -> ✓ Uploaded -> ✕ Failed.
  const renderUploadStatus = (fieldName) => {
    const status = uploadStatus[fieldName];
    const uploaded = uploadedFiles[fieldName];

    if (status === "uploading") {
      const pct = uploadProgress[fieldName] || 0;
      return (
        <div className="mt-1">
          <div className="w-full bg-gray-200 rounded-full h-2">
            <div
              className="bg-blue-500 h-2 rounded-full transition-all duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="text-blue-600 text-sm mt-1">Uploading… {pct}%</p>
        </div>
      );
    }

    if (status === "failed") {
      return (
        <p className="text-red-600 text-sm mt-1">
          ✕ Upload failed — please re-select the file
        </p>
      );
    }

    if (uploaded) {
      return (
        <p className="text-green-600 text-sm mt-1">
          ✓ Uploaded: {uploaded.originalname}
        </p>
      );
    }

    return null;
  };

  const addSortieRow = () => {
    setSortieRows([
      ...sortieRows,
      {
        id: Date.now(), // Use timestamp for unique ID
        aircraft: "",
        category: "",
        typeOfFlight: "",
        ldg: "",
        to: "",
        hours: "",
        minutes: "",
        dateFlown: "",
        validity: "",
      },
    ]);
  };

  const deleteSortieRow = (id) => {
    if (sortieRows.length > 1) {
      setSortieRows((prev) => prev.filter((row) => row.id !== id));
    }
  };

  const handleSortieChange = (id, field, value) => {
    setSortieRows((prev) =>
      prev.map((row) => {
        if (row.id === id) {
          const updated = { ...row, [field]: value };

          // Validate LDG and TO inputs (only 2 digits allowed)
          if (field === "ldg" || field === "to") {
            if (value && !/^\d{0,2}$/.test(value)) {
              return row; // Don't update if validation fails
            }
          }

          // Validate hours (2 digits)
          if (field === "hours") {
            if (value && !/^\d{1,2}$/.test(value)) {
              return row;
            }
          }

          // Validate minutes (2 digits, <=59)
          if (field === "minutes") {
            if (value && (!/^\d{1,2}$/.test(value) || parseInt(value) > 59)) {
              return row;
            }
          }

          // Calculate validity (6 months from dateFlown)
          if (field === "dateFlown" && value) {
            const date = new Date(value);
            const today = new Date();
            date.setMonth(date.getMonth() + 6);
            date.setDate(date.getDate() - 1);

            if (date < today) {
              updated.validity = "OUT OF RECENCY";
            } else {
              updated.validity = formatDateForDisplay(
                date.toISOString().split("T")[0],
              );
            }
          }

          return updated;
        }
        return row;
      }),
    );
  };

  // const calculateSortieSummary = () => {
  //   let totalDayPIC = 0;
  //   let totalNightPIC = 0;
  //   let totalIF = 0;
  //   let totalNightPICLDG = 0;
  //   let totalNightPICTO = 0;

  //   sortieRows.forEach((row) => {
  //     const hours = parseInt(row.hours) || 0;
  //     const minutes = parseInt(row.minutes) || 0;
  //     const totalTime = timeToDecimal(hours, minutes);

  //     if (row.typeOfFlight === "Day PIC") totalDayPIC += totalTime;
  //     if (row.typeOfFlight === "Night PIC") {
  //       totalNightPIC += totalTime;
  //       totalNightPICLDG += parseInt(row.ldg) || 0;
  //       totalNightPICTO += parseInt(row.to) || 0;
  //     }
  //     if (row.typeOfFlight === "IF") totalIF += totalTime;
  //   });

  //   return {
  //     totalDayPIC: decimalToTime(totalDayPIC),
  //     totalNightPIC: decimalToTime(totalNightPIC),
  //     totalIF: decimalToTime(totalIF),
  //     totalNightPICLDG,
  //     totalNightPICTO,
  //   };
  // };

  const calculateSortieSummary = () => {
  let totalDayPIC = 0;
  let totalNightPIC = 0;
  let totalIF = 0;
  let totalNightPICLDG = 0;
  let totalNightPICTO = 0;

  sortieRows.forEach((row) => {
    if (row.validity === "OUT OF RECENCY") return; // ← skip out of recency rows

    const hours = parseInt(row.hours) || 0;
    const minutes = parseInt(row.minutes) || 0;
    const totalTime = timeToDecimal(hours, minutes);

    if (row.typeOfFlight === "Day PIC") totalDayPIC += totalTime;
    if (row.typeOfFlight === "Night PIC") {
      totalNightPIC += totalTime;
      totalNightPICLDG += parseInt(row.ldg) || 0;
      totalNightPICTO += parseInt(row.to) || 0;
    }
    if (row.typeOfFlight === "IF") totalIF += totalTime;
  });

  return {
    totalDayPIC: decimalToTime(totalDayPIC),
    totalNightPIC: decimalToTime(totalNightPIC),
    totalIF: decimalToTime(totalIF),
    totalNightPICLDG,
    totalNightPICTO,
  };
};
  const handleExamDetailChange = (exam, field, value) => {
    setDgcaExamDetails((prev) =>
      prev.map((detail) => {
        if (detail.exam === exam) {
          const updated = { ...detail, [field]: value }; // aircraft bhi handle hoga automatically

          if (field === "resultDate" && value) {
            const resultDate = new Date(value);
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const validityDate = new Date(resultDate);
            validityDate.setFullYear(validityDate.getFullYear() + 2);
            validityDate.setMonth(validityDate.getMonth() + 6);
            validityDate.setDate(validityDate.getDate() - 1);

            const expiryDate = new Date(resultDate);
            expiryDate.setFullYear(expiryDate.getFullYear() + 5);
            expiryDate.setDate(expiryDate.getDate() - 1);

            if (expiryDate < today) {
              updated.validity = "Expired";
            } else if (validityDate < today && expiryDate >= today) {
              updated.validity = "SPL Exam Required";
            } else {
              updated.validity = formatDateForDisplay(
                validityDate.toISOString().split("T")[0],
              );
            }
          }

          return updated;
        }
        return detail;
      }),
    );
  };
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Both helpers defer a tick: they are called immediately after setStatus(),
  // and the status banner mounting at the top of the form shifts everything
  // below it. Scrolling before that reflow lands on the wrong offset.
  const SCROLL_DEFER_MS = 50;

  // A3: bring the status banner into view. Called only for submit-level state
  // changes — never from per-file upload progress, which ticks several times a
  // second and would yank the page while the student is typing.
  const scrollToStatus = () => {
    setTimeout(() => {
      statusRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, SCROLL_DEFER_MS);
  };

  // A1: resolve a field name to its actual element. Returns false when the
  // field is not currently rendered (conditional sections), so the caller can
  // try the next candidate.
  const resolveField = (field) => {
    if (field === "disclaimer") return disclaimerRef.current;
    if (field === "declaration") return declarationRef.current;
    if (field === "recaptcha") return recaptchaRef.current;
    return fileFieldRefs.current[field] || null;
  };

  const scrollToField = (field) => {
    const el = resolveField(field);
    if (!el) return false;
    setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      // preventScroll: focus() would otherwise jump instantly and cancel the
      // smooth scroll we just started.
      el.focus({ preventScroll: true });
    }, SCROLL_DEFER_MS);
    return true;
  };

  // Scroll to the FIRST offending field. Falls back to the status banner when
  // none of the named fields is on screen — the message still names them all.
  const scrollToFirstField = (fields) => {
    for (const field of fields) {
      if (scrollToField(field)) return;
    }
    scrollToStatus();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!disclaimerAccepted || !declarationAccepted) {
      setStatus("❌ Please accept both disclaimer and declaration");
      scrollToFirstField(
        [
          !disclaimerAccepted && "disclaimer",
          !declarationAccepted && "declaration",
        ].filter(Boolean),
      );
      return;
    }

    // reCAPTCHA disabled for local/dev
    if (!recaptchaToken) {
      setStatus("❌ Please complete reCAPTCHA");
      scrollToFirstField(["recaptcha"]);
      return;
    }

    let requiredFiles = [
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

    // if (form.last6MonthsAvailable === "Yes") {
    //   requiredFiles.push("ca40IR");
    //   if (form.signalReception === "Yes") {
    //     requiredFiles.push("signalReceptionTest");
    //   }
    // }
    if (form.last6MonthsAvailable === "Yes" && form.irCheckGiven === "Yes") {
      requiredFiles.push("ca40IR");
      if (form.signalReception === "Yes") {
        requiredFiles.push("signalReceptionTest");
      }
    }

    if (form.hasSPL === "Yes") {
      requiredFiles.push("splDocument");
    }

    if (form.commercialCheckride === "C172") {
      requiredFiles.push("c172CheckrideStatement");
    } else if (form.c172PICOption === "Flight Review / Check Ride on C172 in last 24 months") {
      requiredFiles.push("c172FlightReview");
    }

    if (form.nameChangeProcessed === "Yes") {
      requiredFiles.push("nameChangeCertificate");
    }

    dgcaExamDetails.forEach((detail) => {
      requiredFiles.push(`dgcaExam_${detail.exam}`);
    });

    // §4.9: block submit while any upload is in flight or failed.
    const pendingUploads = Object.entries(uploadStatus).filter(
      ([, s]) => s === "uploading" || s === "failed",
    );
    if (pendingUploads.length > 0) {
      setStatus(
        `❌ Please wait for uploads to finish (or re-select failed files): ${pendingUploads
          .map(([field]) => fieldLabel(field))
          .join(", ")}`,
      );
      scrollToFirstField(pendingUploads.map(([field]) => field));
      return;
    }

    // Single source of truth for "is every required document on the server?".
    // Deliberately does NOT consult `files` (the local File objects): those
    // cannot survive localStorage, so after a refresh they are empty while
    // uploadedFiles is correctly restored. Checking both blocked submission
    // entirely after any refresh.
    const notUploaded = requiredFiles.filter((field) => !uploadedFiles[field]);
    if (notUploaded.length > 0) {
      setStatus(
        `❌ Please upload the following required documents: ${notUploaded
          .map((field) => fieldLabel(field))
          .join(", ")}`,
      );
      scrollToFirstField(notUploaded);
      return;
    }

    setLoading(true);
    setStatus("📤 Validating your submission...");
    // A3: submit-level state change — the student needs to see that the form
    // is now working, especially after a long scroll down to the submit button.
    scrollToStatus();

    try {
      const formWithFormattedDates = { ...form };
      // if (form.licenseValidity)
      //   formWithFormattedDates.licenseValidity = formatDateForDisplay(
      //     form.licenseValidity,
      //   );
      if (form.licenseValidity && form.licenseValidity !== "Lifetime")
        formWithFormattedDates.licenseValidity = formatDateForDisplay(form.licenseValidity);
      if (form.lastFlightDate)
        formWithFormattedDates.lastFlightDate = formatDateForDisplay(
          form.lastFlightDate,
        );
      if (form.irCheckDate)
        formWithFormattedDates.irCheckDate = formatDateForDisplay(
          form.irCheckDate,
        );
      if (form.signalReceptionDate)
        formWithFormattedDates.signalReceptionDate = formatDateForDisplay(
          form.signalReceptionDate,
        );
      if (form.c172CheckrideDate)
        formWithFormattedDates.c172CheckrideDate = formatDateForDisplay(
          form.c172CheckrideDate,
        );
      if (form.medicalValidity)
        formWithFormattedDates.medicalValidity = formatDateForDisplay(
          form.medicalValidity,
        );
      if (form.policeVerificationDate)
        formWithFormattedDates.policeVerificationDate = formatDateForDisplay(
          form.policeVerificationDate,
        );
      if (form.splIssueDate)
        formWithFormattedDates.splIssueDate = formatDateForDisplay(
          form.splIssueDate,
        );
      if (form.splValidity)
        formWithFormattedDates.splValidity = formatDateForDisplay(
          form.splValidity,
        );

      const formattedSortieRows = sortieRows.map((row) => ({
        ...row,
        dateFlown: row.dateFlown ? formatDateForDisplay(row.dateFlown) : "",
        ldgTo: row.ldg && row.to ? `${row.ldg}/${row.to}` : "",
      }));

      const formattedExamDetails = dgcaExamDetails.map((detail) => ({
        ...detail,
        resultDate: detail.resultDate
          ? formatDateForDisplay(detail.resultDate)
          : "",
      }));

      // reCAPTCHA disabled for local/dev
      if (recaptchaToken) {
        formWithFormattedDates.recaptchaToken = recaptchaToken;
      }

      // §4.9: submit sends JSON only — every file was already uploaded in
      // the background as it was selected, so the payload is just formData
      // + the {fieldName: {fileId, mimetype, originalname}} map.
      const submitPayload = {
        formData: {
          ...formWithFormattedDates,
          sortieRows: formattedSortieRows,
          dgcaExamDetails: formattedExamDetails,
        },
        files: uploadedFiles,
        recaptchaToken,
      };

      // ✅ STEP 1: Submit and wait for backend validation
      setStatus("⏳ Submitting to server...");

      const response = await axios.post(
        `${API_URL}/api/submit-conversion-final`,
        submitPayload,
        {
          timeout: 120000,
        },
      );

      if (!response.data.success) {
        throw new Error(response.data.error || "Submission failed");
      }

      // ✅ STEP 2: Backend accepted the submission
      const jobId = response.data.jobId;

      // ✅ STEP 3: Poll the job's terminal status (not the live queue array).
      // Success has exactly one source: the backend explicitly reporting
      // "completed". Absence, "unknown", a poll timeout, or a network
      // failure while polling are all treated as errors — never success.
      let pollAttempts = 0;
      const maxPollAttempts = 300; // 5 minutes at 1s intervals
      let terminalStatus = null;
      let terminalError = null;

      while (pollAttempts < maxPollAttempts) {
        try {
          const jobStatusResponse = await axios.get(
            `${API_URL}/api/job-status/${jobId}`,
          );
          const { status, error } = jobStatusResponse.data;

          if (
            status === "completed" ||
            status === "failed" ||
            status === "unknown"
          ) {
            terminalStatus = status;
            terminalError = error;
            break;
          }

          if (status === "queued") {
            try {
              const queueResponse = await axios.get(
                `${API_URL}/api/queue-status`,
              );
              const jobs = queueResponse.data.jobs || [];
              const position = jobs.findIndex((j) => j.id === jobId);
              setStatus(
                position >= 0
                  ? `⏳ Waiting in queue... (position ${position + 1} of ${jobs.length})`
                  : "⏳ Waiting in queue...",
              );
            } catch {
              setStatus("⏳ Waiting in queue...");
            }
          } else if (status === "processing") {
            setStatus("⚙️ Processing your application...");
          } else if (status === "retrying") {
            setStatus("🔄 Retrying... Please wait...");
          }

          await delay(1000);
          pollAttempts++;
        } catch (pollError) {
          console.error("Poll error:", pollError);
          await delay(1000);
          pollAttempts++;
        }
      }

      if (terminalStatus === "completed") {
        // ✅ STEP 4: Show success — the only path that reaches this message
        setStatus("✅ Application submitted successfully!");
        scrollToStatus();
        await delay(2000);

        setShowThankYouPopup(true);
        setStatus("");

        // ✅ STEP 5: Clear everything — only once success is confirmed
        setForm(initialState);
        setFiles({});
        setFileErrors({});
        setUploadedFiles({});
        setUploadStatus({});
        setUploadProgress({});
        setDisclaimerAccepted(false);
        setDeclarationAccepted(false);
        setRecaptchaToken(null);
        setSortieRows([
          {
            id: Date.now(),
            aircraft: "",
            category: "",
            typeOfFlight: "",
            ldg: "",
            to: "",
            hours: "",
            minutes: "",
            dateFlown: "",
            validity: "",
          },
        ]);
        setDgcaExamDetails([]);

        clearLocalStorage();

        if (formRef.current) {
          formRef.current.reset();
        }

        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // Any other outcome is an error. The student's data must survive so
      // they can retry — do not clear form state or localStorage here.
      if (terminalStatus === "failed") {
        if (terminalError) console.error("Job failed:", terminalError);
        setStatus(`❌ Processing failed. Please contact support. Ref: ${jobId}`);
      } else {
        // "unknown", or the poll window was exhausted without a terminal
        // status (terminalStatus is still null)
        setStatus(
          "❌ Could not confirm your submission. Contact support before resubmitting.",
        );
      }
      scrollToStatus();
    } catch (err) {
      console.error("Submission error:", err);

      // §4.9: the server names the fields it could not use — 410 when an
      // uploaded file has expired off disk, 400 when its stored type is
      // missing. Either way, clear state for only the named fields so the
      // student re-selects just those — never the whole form.
      const expiredFields = err.response?.data?.expiredFields;
      if (Array.isArray(expiredFields) && expiredFields.length > 0) {
        setUploadedFiles((prev) => {
          const next = { ...prev };
          expiredFields.forEach((field) => delete next[field]);
          return next;
        });
        setUploadStatus((prev) => {
          const next = { ...prev };
          expiredFields.forEach((field) => delete next[field]);
          return next;
        });
        setUploadProgress((prev) => {
          const next = { ...prev };
          expiredFields.forEach((field) => delete next[field]);
          return next;
        });
        setFiles((prev) => {
          const next = { ...prev };
          expiredFields.forEach((field) => delete next[field]);
          return next;
        });
        // Clear the native input too — otherwise the browser keeps showing
        // the old filename next to a field our UI now reports as empty.
        expiredFields.forEach((field) => {
          const input = formRef.current?.querySelector(`input[name="${field}"]`);
          if (input) input.value = "";
        });
        setStatus(
          `❌ These documents need to be re-selected: ${expiredFields
            .map((field) => fieldLabel(field))
            .join(", ")}. Please re-select them and submit again.`,
        );
        scrollToFirstField(expiredFields);
        return;
      }

      let errorMessage = "Submission failed. Please try again.";

      if (err.code === "ECONNABORTED") {
        errorMessage =
          "Request timeout. Your data may still be processing. Please contact support if you don't receive confirmation within 1 hour.";
      } else if (err.response?.data?.error) {
        errorMessage = err.response.data.error;
      } else if (err.request) {
        errorMessage = "Network error. Please check your internet connection.";
      } else if (err.message) {
        errorMessage = err.message;
      }

      setStatus(`❌ ${errorMessage}`);
      scrollToStatus();
    } finally {
      setLoading(false);
    }
  };

  const sortieSummary = calculateSortieSummary();

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <FormHeader />

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="bg-white shadow-2xl rounded-3xl p-8 sm:p-12 border border-gray-200 lg:w-[90%] mx-auto"
        >
          {status && (
            <div
              ref={statusRef}
              className={`mb-8 p-4 rounded-2xl text-center font-medium text-lg ${
                status.includes("successfully")
                  ? "bg-green-100 text-green-800 border-2 border-green-200"
                  : "bg-red-100 text-red-800 border-2 border-red-200"
              }`}
            >
              {status}
            </div>
          )}

          {/* A2: one switch that makes the whole form body read-only while a
              submission is in flight. Every input, radio, checkbox, textarea,
              file picker, the sortie table's Add/Delete buttons and the DGCA
              exam checkboxes inherit :disabled from this fieldset, so nothing
              gets missed the way per-input flags do.

              Tailwind's preflight already zeroes fieldset margin/padding/
              border; min-w-0 additionally cancels the UA's
              min-inline-size: min-content, which would otherwise stop the
              inner grids from shrinking below their content width.

              The status banner above and the submit button below are
              deliberately outside: the banner must stay at full contrast, and
              the button keeps its own disabled logic. */}
          <fieldset
            disabled={loading}
            className={`min-w-0 border-0 p-0 m-0 transition-opacity duration-200 ${
              loading ? "opacity-60" : "opacity-100"
            }`}
          >

          {/* 1. Personal Details */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              1. Personal Details
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Full Name (As per Official Records)
                  <span className="text-red-500">*</span>
                </label>
                <input
                  name="fullName"
                  value={form.fullName}
                  placeholder="Enter Full Name"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  onChange={handleChange}
                  required
                />
              </div>

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Age<span className="text-red-500">*</span>
                </label>

                <input
                  type="number"
                  name="age"
                  value={form.age}
                  placeholder="Enter Your Age"
                  inputMode="numeric"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  required
                  onChange={handleChange}
                  onBlur={() => {
                    if (form.age && Number(form.age) < 18) {
                      setForm({ ...form, age: "" });
                      alert("Age must be 18 or above");
                    }
                  }}
                />
              </div>

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Gender<span className="text-red-500">*</span>
                </label>
                <div className="flex space-x-6 mt-2">
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="gender"
                      value="Male"
                      checked={form.gender === "Male"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    Male
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="gender"
                      value="Female"
                      checked={form.gender === "Female"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    Female
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Nationality<span className="text-red-500">*</span>
                </label>
                <div className="flex space-x-6 mt-2">
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="nationality"
                      value="Indian National"
                      checked={form.nationality === "Indian National"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    Indian National
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="nationality"
                      value="Foreign National"
                      checked={form.nationality === "Foreign National"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    Foreign National
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Mobile Number (WhatsApp)
                  <span className="text-red-500">*</span>
                </label>
                <input
                  name="mobile"
                  value={form.mobile}
                  type="tel"
                  placeholder="Enter Your 10-Digit Mobile Number"
                  inputMode="numeric"
                  pattern="[0-9]{10}"
                  maxLength={10}
                  onInput={(e) =>
                    (e.target.value = e.target.value.replace(/\D/g, ""))
                  }
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  required
                  onChange={handleChange}
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Email ID<span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  name="email"
                  value={form.email}
                  placeholder="your@email.com"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  required
                  onChange={handleChange}
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Passport Size Photo (413 x 531 pixels)
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="passportPhoto"
                  ref={registerFileField("passportPhoto")}
                  accept="image/jpeg, image/jpg"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.passportPhoto
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["passportPhoto"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Required dimensions: 413 x 531 pixels (35mm x 45mm at 300
                  DPI), JPG/JPEG only, Max 2MB
                </p>
                <a
                  href="https://www.reduceimages.com/"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-blue-600 text-sm mt-1 inline-block hover:underline"
                >
                  Click Here to Resize Your Photo
                </a>
                {fileErrors.passportPhoto && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.passportPhoto}
                  </p>
                )}
                {!fileErrors.passportPhoto && renderUploadStatus("passportPhoto")}
              </div>
            </div>
          </section>

          {/* 2. License Details */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              2. License Details
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Which Contracting State License Do You Hold?
                  <span className="text-red-500">*</span>
                </label>
                <input
                  name="contractingState"
                  value={form.contractingState}
                  placeholder="Enter Country Name"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  required
                  onChange={handleChange}
                />
              </div>

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  License Validity Date (DD/MM/YYYY)
                  <span className="text-red-500">*</span>
                </label>

                {form.licenseValidity !== "Lifetime" ? (
                  <input
                    type="date"
                    name="licenseValidity"
                    value={form.licenseValidity}
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                    required
                    onChange={handleChange}
                  />
                ) : (
                  <input
                    type="text"
                    value="Lifetime"
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100 text-gray-600"
                  />
                )}

                <div className="flex items-center gap-2 mt-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.licenseValidity === "Lifetime"}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setForm((prev) => ({
                            ...prev,
                            licenseValidity: "Lifetime",
                          }));
                        } else {
                          setForm((prev) => ({ ...prev, licenseValidity: "" }));
                        }
                      }}
                      className="w-4 h-4 cursor-pointer"
                    />
                    <span className="text-gray-700 font-medium">Lifetime</span>
                  </label>
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  License Endorsement<span className="text-red-500">*</span>
                </label>
                <div className="flex space-x-6 mt-2">
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="licenseEndorsement"
                      value="SE"
                      checked={form.licenseEndorsement === "SE"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    SE
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="licenseEndorsement"
                      value="SE IR"
                      checked={form.licenseEndorsement === "SE IR"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    SE IR
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="licenseEndorsement"
                      value="SE ME IR"
                      checked={form.licenseEndorsement === "SE ME IR"}
                      className="mr-2 text-blue-500 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                    SE ME IR
                  </label>
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload Foreign License<span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="foreignLicense"
                  ref={registerFileField("foreignLicense")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.foreignLicense
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["foreignLicense"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.foreignLicense && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.foreignLicense}
                  </p>
                )}
                {!fileErrors.foreignLicense && renderUploadStatus("foreignLicense")}
              </div>
            </div>
          </section>

          {/* 3. Flying Experience */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              3. Total Flying Hours
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  SE (HH:MM)<span className="text-red-500">*</span>
                </label>
                <div className="flex gap-2">
                  <input
                    name="totalSEHours"
                    type="number"
                    min="0"
                    placeholder="HH"
                    value={form.totalSEHours}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                  <span className="flex items-center">:</span>
                  <input
                    name="totalSEMinutes"
                    type="number"
                    min="0"
                    max="59"
                    placeholder="MM"
                    value={form.totalSEMinutes}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                </div>
              </div>

              {form.licenseEndorsement === "SE ME IR" && (
                <div>
                  <label className="block text-lg font-bold text-gray-700 mb-2">
                    ME (HH:MM)<span className="text-red-500">*</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      name="totalMEHours"
                      type="number"
                      min="0"
                      placeholder="HH"
                      value={form.totalMEHours}
                      className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      required
                      onChange={handleChange}
                    />
                    <span className="flex items-center">:</span>
                    <input
                      name="totalMEMinutes"
                      type="number"
                      min="0"
                      max="59"
                      placeholder="MM"
                      value={form.totalMEMinutes}
                      className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      required
                      onChange={handleChange}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Total
                </label>
                <input
                  name="totalHours"
                  type="text"
                  value={form.totalHours}
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100"
                  disabled
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Aircraft Types Flown (Mention All)
                  <span className="text-red-500">*</span>
                </label>
                <input
                  name="aircraftTypes"
                  value={form.aircraftTypes}
                  placeholder="e.g., C172, C152, PA28"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  required
                  onChange={handleChange}
                />
              </div>

              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Date of Last Flight (DD/MM/YYYY)
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  name="lastFlightDate"
                  value={form.lastFlightDate}
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200"
                  required
                  onChange={handleChange}
                />
              </div>
            </div>
          </section>

          {/* 4. Last 6 Months Flying Experience */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              4. Last 6 Months of Flying Experience
            </h3>
            <div className="mb-6">
              <label className="block text-lg font-bold text-gray-700 mb-2">
                Last 6 Months of Flying Experience Available?
                <span className="text-red-500">*</span>
              </label>
              <div className="flex space-x-6 mt-2">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="last6MonthsAvailable"
                    value="Yes"
                    checked={form.last6MonthsAvailable === "Yes"}
                    className="mr-2 text-blue-500 focus:ring-blue-300"
                    required
                    onChange={handleChange}
                  />
                  Yes
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="last6MonthsAvailable"
                    value="No"
                    checked={form.last6MonthsAvailable === "No"}
                    className="mr-2 text-blue-500 focus:ring-blue-300"
                    required
                    onChange={handleChange}
                  />
                  No
                </label>
              </div>
            </div>

            {form.last6MonthsAvailable === "Yes" && (
              <>
                {/* Sortie Details Table */}
                <div className="mb-8">
                  <h4 className="text-xl font-bold text-gray-800 mb-4">
                    Last 6 Months Sortie Wise Details
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse border border-gray-300">
                      <thead>
                        <tr className="bg-gray-100">
                          <th className="border border-gray-300 px-4 py-2">
                            Aircraft
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Aircraft Category
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Type of Flight
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            LDG/TO (Only for Night Pic)
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Hours
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Minutes
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Date Flown (DD/MM/YYYY)
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Validity
                          </th>
                          <th className="border border-gray-300 px-4 py-2">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortieRows.map((row) => (
                          <tr key={row.id}>
                            <td className="border border-gray-300 px-2 py-2">
                              <input
                                type="text"
                                value={row.aircraft}
                                onChange={(e) =>
                                  handleSortieChange(
                                    row.id,
                                    "aircraft",
                                    e.target.value,
                                  )
                                }
                                className="w-full px-2 py-1 border border-gray-300 rounded"
                                required
                              />
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <select
                                value={row.category}
                                onChange={(e) =>
                                  handleSortieChange(
                                    row.id,
                                    "category",
                                    e.target.value,
                                  )
                                }
                                className="w-full px-2 py-1 border border-gray-300 rounded"
                                required
                              >
                                <option value="">Select</option>
                                <option value="SE">SE</option>
                                <option value="ME">ME</option>
                              </select>
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <select
                                value={row.typeOfFlight}
                                onChange={(e) =>
                                  handleSortieChange(
                                    row.id,
                                    "typeOfFlight",
                                    e.target.value,
                                  )
                                }
                                className="w-full px-2 py-1 border border-gray-300 rounded"
                                required
                              >
                                <option value="">Select</option>
                                <option value="Day PIC">Day PIC</option>
                                <option value="Night PIC">Night PIC</option>
                                <option value="IF">IF</option>
                              </select>
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={row.ldg}
                                  onChange={(e) =>
                                    handleSortieChange(
                                      row.id,
                                      "ldg",
                                      e.target.value,
                                    )
                                  }
                                  disabled={row.typeOfFlight !== "Night PIC"}
                                  placeholder="--"
                                  maxLength={2}
                                  className="w-12 px-2 py-1 border border-gray-300 rounded disabled:bg-gray-100 text-center"
                                />
                                <span>/</span>
                                <input
                                  type="text"
                                  value={row.to}
                                  onChange={(e) =>
                                    handleSortieChange(
                                      row.id,
                                      "to",
                                      e.target.value,
                                    )
                                  }
                                  disabled={row.typeOfFlight !== "Night PIC"}
                                  placeholder="--"
                                  maxLength={2}
                                  className="w-12 px-2 py-1 border border-gray-300 rounded disabled:bg-gray-100 text-center"
                                />
                              </div>
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <input
                                type="number"
                                min="0"
                                max="99"
                                value={row.hours}
                                onChange={(e) =>
                                  handleSortieChange(
                                    row.id,
                                    "hours",
                                    e.target.value,
                                  )
                                }
                                placeholder="HH"
                                className="w-full px-2 py-1 border border-gray-300 rounded [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                required
                              />
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <input
                                type="number"
                                min="0"
                                max="59"
                                value={row.minutes}
                                onChange={(e) =>
                                  handleSortieChange(
                                    row.id,
                                    "minutes",
                                    e.target.value,
                                  )
                                }
                                placeholder="MM"
                                className="w-full px-2 py-1 border border-gray-300 rounded [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                required
                              />
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <input
                                type="date"
                                value={row.dateFlown}
                                onChange={(e) =>
                                  handleSortieChange(
                                    row.id,
                                    "dateFlown",
                                    e.target.value,
                                  )
                                }
                                className="w-full px-2 py-1 border border-gray-300 rounded"
                                required
                              />
                            </td>
                            <td className="border border-gray-300 px-2 py-2">
                              <input
                                type="text"
                                value={row.validity}
                                disabled
                                className={`w-full px-2 py-1 border border-gray-300 rounded text-sm ${
                                  row.validity === "OUT OF RECENCY"
                                    ? "bg-red-100 text-red-700 font-bold"
                                    : "bg-gray-100"
                                }`}
                              />
                            </td>
                            <td className="border border-gray-300 px-2 py-2 text-center">
                              {sortieRows.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => deleteSortieRow(row.id)}
                                  className="text-red-600 hover:text-red-800 font-bold text-xl"
                                  title="Delete row"
                                >
                                  ✕
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    type="button"
                    onClick={addSortieRow}
                    className="mt-4 px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Add One More Row
                  </button>
                  <div className="mt-6 bg-blue-50 p-4 rounded-lg">
                    <h5 className="font-bold text-lg mb-2">Summary</h5>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                      <div>
                        <p className="font-semibold">Total Day PIC:</p>
                        <p>
                          {sortieSummary.totalDayPIC.hours} hrs{" "}
                          {sortieSummary.totalDayPIC.minutes} min
                        </p>
                      </div>
                      <div>
                        <p className="font-semibold">Total Night PIC:</p>
                        <p>
                          {sortieSummary.totalNightPIC.hours} hrs{" "}
                          {sortieSummary.totalNightPIC.minutes} min
                        </p>
                      </div>
                      <div>
                        <p className="font-semibold">Total Night TO:</p>
                        <p>{sortieSummary.totalNightPICTO}</p>
                      </div>
                      <div>
                        <p className="font-semibold">Total Night LDG:</p>
                        <p>{sortieSummary.totalNightPICLDG}</p>
                      </div>
                      <div>
                        <p className="font-semibold">
                          Total Instrument Flying:
                        </p>
                        <p>
                          {sortieSummary.totalIF.hours} hrs{" "}
                          {sortieSummary.totalIF.minutes} min
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
                {/* IR Check Given? */}
                <div className="mb-8">
                  <h4 className="text-xl font-bold text-gray-800 mb-4">
                    IR Check Given? <span className="text-red-500">*</span>
                  </h4>
                  <div className="flex space-x-6 mb-6">
                    <label className="flex items-center">
                      <input
                        type="radio"
                        name="irCheckGiven"
                        value="Yes"
                        checked={form.irCheckGiven === "Yes"}
                        className="mr-2 text-blue-500 focus:ring-blue-300"
                        required
                        onChange={handleChange}
                      />
                      Yes
                    </label>
                    <label className="flex items-center">
                      <input
                        type="radio"
                        name="irCheckGiven"
                        value="No"
                        checked={form.irCheckGiven === "No"}
                        className="mr-2 text-blue-500 focus:ring-blue-300"
                        required
                        onChange={handleChange}
                      />
                      No
                    </label>
                  </div>

                  {form.irCheckGiven === "Yes" && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {/* Aircraft Flown */}
                      <div>
                        <label className="block text-lg font-bold text-gray-700 mb-2">
                          Aircraft Flown<span className="text-red-500">*</span>
                        </label>
                        <input
                          name="irCheckAircraft"
                          value={form.irCheckAircraft}
                          placeholder="Enter Aircraft Type"
                          className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300"
                          required
                          onChange={handleChange}
                        />
                      </div>

                      {/* Date */}
                      <div>
                        <label className="block text-lg font-bold text-gray-700 mb-2">
                          Date (DD/MM/YYYY)
                          <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="date"
                          name="irCheckDate"
                          value={form.irCheckDate}
                          className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300"
                          required
                          onChange={handleChange}
                        />
                      </div>

                      {/* Validity */}
                      <div>
                        <label className="block font-semibold mb-2">
                          Validity (DD/MM/YYYY)
                        </label>
                        <input
                          type="text"
                          value={form.irCheckValidity}
                          disabled
                          className={`w-full px-4 py-3 border border-gray-300 rounded-xl ${
                            form.irCheckValidity === "OUT OF RECENCY"
                              ? "bg-red-100 text-red-700 font-bold"
                              : "bg-gray-100"
                          }`}
                        />
                      </div>

                      {/* Upload CA-40 */}
                      <div>
                        <label className="block text-lg font-bold text-gray-700 mb-2">
                          Upload CA-40 IR Performa
                          <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="file"
                          name="ca40IR"
                          ref={registerFileField("ca40IR")}
                          accept="application/pdf"
                          className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                            fileErrors.ca40IR
                              ? "border-red-400 bg-red-50"
                              : "border-gray-300"
                          }`}
                          required={!uploadedFiles["ca40IR"]}
                          onChange={handleFile}
                        />
                        <p className="text-sm text-gray-600 mt-1">
                          Only PDF files allowed, less than 2MB
                        </p>
                        <a
                          href="https://skyproaviation.org/wp-content/uploads/2026/01/Example-CA-40.pdf"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 text-sm inline-block"
                        >
                          Example CA-40
                        </a>
                        {fileErrors.ca40IR && (
                          <p className="text-red-600 text-sm mt-1">
                            {fileErrors.ca40IR}
                          </p>
                        )}
                        {!fileErrors.ca40IR && renderUploadStatus("ca40IR")}
                      </div>

                      {/* Signal Reception — nested inside IR Check Yes */}
                      <div className="md:col-span-2 mt-2">
                        <label className="block text-lg font-bold text-gray-700 mb-2">
                          Signal Reception Test Given?
                          <span className="text-red-500">*</span>
                        </label>
                        <div className="flex space-x-6 mb-4">
                          <label className="flex items-center">
                            <input
                              type="radio"
                              name="signalReception"
                              value="Yes"
                              checked={form.signalReception === "Yes"}
                              className="mr-2"
                              required
                              onChange={handleChange}
                            />
                            Yes
                          </label>
                          <label className="flex items-center">
                            <input
                              type="radio"
                              name="signalReception"
                              value="No"
                              checked={form.signalReception === "No"}
                              className="mr-2"
                              required
                              onChange={handleChange}
                            />
                            No
                          </label>
                        </div>

                        {form.signalReception === "Yes" && (
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <div>
                              <label className="block text-lg font-bold text-gray-700 mb-2">
                                Date (DD/MM/YYYY)
                                <span className="text-red-500">*</span>
                              </label>
                              <input
                                type="date"
                                name="signalReceptionDate"
                                value={form.signalReceptionDate}
                                className="w-full px-4 py-3 border border-gray-300 rounded-xl"
                                required
                                onChange={handleChange}
                              />
                            </div>
                            <div>
                              <label className="block text-lg font-bold text-gray-700 mb-2">
                                Validity (DD/MM/YYYY)
                              </label>
                              <input
                                type="text"
                                value={form.signalReceptionValidity}
                                disabled
                                className={`w-full px-4 py-3 border border-gray-300 rounded-xl ${
                                  form.signalReceptionValidity ===
                                  "OUT OF RECENCY"
                                    ? "bg-red-100 text-red-700 font-bold"
                                    : "bg-gray-100"
                                }`}
                              />
                            </div>
                            <div>
                              <label className="block text-lg font-bold text-gray-700 mb-2">
                                Upload Signal Reception Test
                                <span className="text-red-500">*</span>
                              </label>
                              <input
                                type="file"
                                name="signalReceptionTest"
                                ref={registerFileField("signalReceptionTest")}
                                accept="application/pdf"
                                className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                                  fileErrors.signalReceptionTest
                                    ? "border-red-400 bg-red-50"
                                    : "border-gray-300"
                                }`}
                                required={!uploadedFiles["signalReceptionTest"]}
                                onChange={handleFile}
                              />
                              <p className="text-sm text-gray-600 mt-1">
                                Only PDF files allowed, less than 2MB
                              </p>
                              {fileErrors.signalReceptionTest && (
                                <p className="text-red-600 text-sm mt-1">
                                  {fileErrors.signalReceptionTest}
                                </p>
                              )}
                              {!fileErrors.signalReceptionTest &&
                                renderUploadStatus("signalReceptionTest")}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>

          {/* 5. Commercial Checkride */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              5. Commercial Checkride
            </h3>
            <div className="mb-6">
              <label className="block text-lg font-bold text-gray-700 mb-2">
                Checkride Type<span className="text-red-500">*</span>
              </label>
              <div className="flex space-x-6">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="commercialCheckride"
                    value="C172"
                    checked={form.commercialCheckride === "C172"}
                    className="mr-2"
                    required
                    onChange={handleChange}
                  />
                  C172
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="commercialCheckride"
                    value="Other Than C172"
                    checked={form.commercialCheckride === "Other Than C172"}
                    className="mr-2"
                    required
                    onChange={handleChange}
                  />
                  Other Than C172
                </label>
              </div>
            </div>

            {form.commercialCheckride === "C172" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-lg font-bold text-gray-700 mb-2">
                    Date of Checkride (DD/MM/YYYY)
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    name="c172CheckrideDate"
                    value={form.c172CheckrideDate}
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl"
                    required
                    onChange={handleChange}
                  />
                </div>
                <div>
                  <label className="block text-lg font-bold text-gray-700 mb-2">
                    Upload C172 Commercial Checkride Statement
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="file"
                    name="c172CheckrideStatement"
                    ref={registerFileField("c172CheckrideStatement")}
                    accept="application/pdf"
                    className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                      fileErrors.c172CheckrideStatement
                        ? "border-red-400 bg-red-50"
                        : "border-gray-300"
                    }`}
                    required={!uploadedFiles["c172CheckrideStatement"]}
                    onChange={handleFile}
                  />
                  <p className="text-sm text-gray-600 mt-1">
                    Only PDF files allowed, less than 2MB
                  </p>
                  {fileErrors.c172CheckrideStatement && (
                    <p className="text-red-600 text-sm mt-1">
                      {fileErrors.c172CheckrideStatement}
                    </p>
                  )}
                  {!fileErrors.c172CheckrideStatement &&
                    renderUploadStatus("c172CheckrideStatement")}
                </div>
              </div>
            )}

            {form.commercialCheckride === "Other Than C172" && (
              <div className="mb-6">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Select One<span className="text-red-500">*</span>
                </label>
                <div className="space-y-3">
                  <label className="flex items-start">
                    <input
                      type="radio"
                      name="c172PICOption"
                      value="10 hrs PIC on C172 in the last 24 Months"
                      checked={form.c172PICOption === "10 hrs PIC on C172 in the last 24 Months"}
                      className="mr-3 mt-1"
                      required
                      onChange={handleChange}
                    />
                    <span>I have 10 hrs PIC on C172 in the last 24 Months</span>
                  </label>
                  <label className="flex items-start">
                    <input
                      type="radio"
                      name="c172PICOption"
                      value="Flight Review / Check Ride on C172 in last 24 months"
                      checked={form.c172PICOption === "Flight Review / Check Ride on C172 in last 24 months"}
                      className="mr-3 mt-1"
                      required
                      onChange={handleChange}
                    />
                    <span>
                      I have given a Flight review/Check ride/Flight Test/Skill
                      Tests (any one) on C172 in the last 24 Months
                    </span>
                  </label>
                  <label className="flex items-start">
                    <input
                      type="radio"
                      name="c172PICOption"
                      value="Neither 10 hrs PIC nor Flight Review on C172"
                      checked={form.c172PICOption === "Neither 10 hrs PIC nor Flight Review on C172"}
                      className="mr-3 mt-1"
                      required
                      onChange={handleChange}
                    />
                    <span>
                      I don't have 10 hrs PIC or given a Flight review/Check
                      ride/Flight Test/Skill Tests (any one) on C172 in the last
                      24 Months
                    </span>
                  </label>
                </div>

                {form.c172PICOption === "Flight Review / Check Ride on C172 in last 24 months" && (
                  <div className="mt-4">
                    <label className="block text-lg font-bold text-gray-700 mb-2">
                      Upload Flight review/Check ride/Flight Test/Skill Tests on
                      C172<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="file"
                      name="c172FlightReview"
                      ref={registerFileField("c172FlightReview")}
                      accept="application/pdf"
                      className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                        fileErrors.c172FlightReview
                          ? "border-red-400 bg-red-50"
                          : "border-gray-300"
                      }`}
                      required={!uploadedFiles["c172FlightReview"]}
                      onChange={handleFile}
                    />
                    <p className="text-sm text-gray-600 mt-1">
                      Only PDF files allowed, less than 2MB
                    </p>
                    {fileErrors.c172FlightReview && (
                      <p className="text-red-600 text-sm mt-1">
                        {fileErrors.c172FlightReview}
                      </p>
                    )}
                    {!fileErrors.c172FlightReview &&
                      renderUploadStatus("c172FlightReview")}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 6. PIC Experience */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              6. PIC Experience
            </h3>
            <div className="grid grid-cols-1 gap-6">
              {/* Total PIC Experience — HH:MM */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Total PIC Experience (HH:MM)
                  <span className="text-red-500">*</span>
                </label>
                <div className="flex gap-2 items-center">
                  <input
                    name="totalPICExperienceHours"
                    type="number"
                    min="0"
                    placeholder="HH"
                    value={form.totalPICExperienceHours}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                  <span className="text-xl font-bold">:</span>
                  <input
                    name="totalPICExperienceMinutes"
                    type="number"
                    min="0"
                    max="59"
                    placeholder="MM"
                    value={form.totalPICExperienceMinutes}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                </div>
              </div>

              {/* Upload 100 hrs PIC Statement */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload 100 hrs PIC Statement
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="pic100Statement"
                  ref={registerFileField("pic100Statement")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${fileErrors.pic100Statement ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                  required={!uploadedFiles["pic100Statement"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.pic100Statement && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.pic100Statement}
                  </p>
                )}
                {!fileErrors.pic100Statement && renderUploadStatus("pic100Statement")}
              </div>

              {/* Upload 300 nm Cross Country Statement */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload 300 nm Cross Country Statement
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="crossCountry300Statement"
                  ref={registerFileField("crossCountry300Statement")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${fileErrors.crossCountry300Statement ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                  required={!uploadedFiles["crossCountry300Statement"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.crossCountry300Statement && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.crossCountry300Statement}
                  </p>
                )}
                {!fileErrors.crossCountry300Statement &&
                  renderUploadStatus("crossCountry300Statement")}
              </div>

              {/* Total PIC Cross-country — HH:MM */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Total PIC Cross-country Experience (HH:MM)
                  <span className="text-red-500">*</span>
                </label>
                <div className="flex gap-2 items-center">
                  <input
                    name="totalPICCrossCountryHours"
                    type="number"
                    min="0"
                    placeholder="HH"
                    value={form.totalPICCrossCountryHours}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                  <span className="text-xl font-bold">:</span>
                  <input
                    name="totalPICCrossCountryMinutes"
                    type="number"
                    min="0"
                    max="59"
                    placeholder="MM"
                    value={form.totalPICCrossCountryMinutes}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                </div>
              </div>

              {/* Upload Total PIC Cross-country Statement */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload Total PIC Cross-country Statement
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="picCrossCountryStatement"
                  ref={registerFileField("picCrossCountryStatement")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${fileErrors.picCrossCountryStatement ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                  required={!uploadedFiles["picCrossCountryStatement"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.picCrossCountryStatement && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.picCrossCountryStatement}
                  </p>
                )}
                {!fileErrors.picCrossCountryStatement &&
                  renderUploadStatus("picCrossCountryStatement")}
              </div>

              {/* Total Instrument Time — 3 rows */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Total Instrument Time<span className="text-red-500">*</span>
                </label>

                <p className="text-sm font-semibold text-gray-600 mb-1">
                  On Actual Aircraft (HH:MM)
                </p>
                <div className="flex gap-2 items-center mb-4">
                  <input
                    name="instrumentActualHours"
                    type="number"
                    min="0"
                    placeholder="HH"
                    value={form.instrumentActualHours}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                  <span className="text-xl font-bold">:</span>
                  <input
                    name="instrumentActualMinutes"
                    type="number"
                    min="0"
                    max="59"
                    placeholder="MM"
                    value={form.instrumentActualMinutes}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                </div>

                <p className="text-sm font-semibold text-gray-600 mb-1">
                  On Simulator (HH:MM)
                </p>
                <div className="flex gap-2 items-center mb-4">
                  <input
                    name="instrumentSimulatorHours"
                    type="number"
                    min="0"
                    placeholder="HH"
                    value={form.instrumentSimulatorHours}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                  <span className="text-xl font-bold">:</span>
                  <input
                    name="instrumentSimulatorMinutes"
                    type="number"
                    min="0"
                    max="59"
                    placeholder="MM"
                    value={form.instrumentSimulatorMinutes}
                    className="w-1/2 px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    required
                    onChange={handleChange}
                  />
                </div>

                <p className="text-sm font-semibold text-gray-600 mb-1">
                  Total (HH:MM)
                </p>
                <input
                  type="text"
                  value={form.totalInstrumentTime}
                  disabled
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100 text-gray-700"
                />
              </div>

              {/* Upload Total Instrument Time Statement */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload Total Instrument Time Statement
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="instrumentTimeStatement"
                  ref={registerFileField("instrumentTimeStatement")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${fileErrors.instrumentTimeStatement ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                  required={!uploadedFiles["instrumentTimeStatement"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.instrumentTimeStatement && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.instrumentTimeStatement}
                  </p>
                )}
                {!fileErrors.instrumentTimeStatement &&
                  renderUploadStatus("instrumentTimeStatement")}
              </div>
            </div>
          </section>

          {/* 7. Medical & Exams */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              7. DGCA Class-1 Medical Assessment
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Validity (DD/MM/YYYY)<span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  name="medicalValidity"
                  value={form.medicalValidity}
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl"
                  required
                  onChange={handleChange}
                />
              </div>
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload DGCA Class-1 Medical Assessment
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="medicalAssessment"
                  ref={registerFileField("medicalAssessment")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.medicalAssessment
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["medicalAssessment"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                <p className="text-sm text-red-600 mt-1">
                  *Note - Please do Not Upload the CA-35 Form/Class-2 Medical
                </p>
                {fileErrors.medicalAssessment && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.medicalAssessment}
                  </p>
                )}
                {!fileErrors.medicalAssessment && renderUploadStatus("medicalAssessment")}
              </div>
            </div>

            <h4 className="text-xl font-bold text-gray-800 mb-4">
              DGCA Exams Cleared
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              {[
                { key: "airNavigation", label: "Air Navigation" },
                { key: "meteorology", label: "Meteorology" },
                { key: "airRegulations", label: "Air Regulations" },
                { key: "technicalGeneral", label: "Technical General" },
                { key: "technicalSpecific", label: "Technical Specific" },
                {
                  key: "compositePaper",
                  label: "Composite Paper (Meteorology + Navigation)",
                },
              ].map((exam) => (
                <label key={exam.key} className="flex items-center">
                  <input
                    type="checkbox"
                    name={`dgcaExams.${exam.key}`}
                    checked={form.dgcaExams[exam.key]}
                    onChange={handleChange}
                    className="mr-3 w-5 h-5"
                  />
                  <span className="font-medium">{exam.label}</span>
                </label>
              ))}
            </div>

            {dgcaExamDetails.length > 0 && (
              <div className="mt-6">
                <h5 className="text-lg font-bold mb-4">Exam Details</h5>
                {dgcaExamDetails.map((detail) => (
                  <div
                    key={detail.exam}
                    className="mb-6 p-4 border border-gray-300 rounded-xl"
                  >
                    {/* <h6 className="font-bold mb-3 capitalize">
                      {detail.exam.replace(/([A-Z])/g, " $1").trim()}
                    </h6> */}
                    <h6 className="font-bold mb-3">
                      {formatExamName(detail.exam)}
                    </h6>
                    {/* Aircraft field — sirf Technical Specific ke liye */}
                    {detail.exam === "technicalSpecific" && (
                      <div className="mb-4">
                        <label className="block font-semibold mb-2">
                          Aircraft<span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={detail.aircraft || ""}
                          onChange={(e) =>
                            handleExamDetailChange(
                              detail.exam,
                              "aircraft",
                              e.target.value,
                            )
                          }
                          placeholder="e.g., C172, PA28"
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-300"
                          required
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block font-semibold mb-2">
                          Exam Result Date (DD/MM/YYYY)
                          <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="date"
                          value={detail.resultDate}
                          onChange={(e) =>
                            handleExamDetailChange(
                              detail.exam,
                              "resultDate",
                              e.target.value,
                            )
                          }
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                          required
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-2">
                          Validity (DD/MM/YYYY)
                        </label>
                        <input
                          type="text"
                          value={detail.validity}
                          disabled
                          className={`w-full px-4 py-2 border border-gray-300 rounded-lg ${
                            detail.validity === "OUT OF RECENCY"
                              ? "bg-red-100 text-red-700 font-bold"
                              : "bg-gray-100"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-2">
                          Upload Proof<span className="text-red-500">*</span>
                        </label>
                        <input
                          type="file"
                          name={`dgcaExam_${detail.exam}`}
                          ref={registerFileField(`dgcaExam_${detail.exam}`)}
                          accept="application/pdf"
                          className={`w-full px-4 py-2 border-2 border-dashed rounded-lg focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                            fileErrors[`dgcaExam_${detail.exam}`]
                              ? "border-red-400 bg-red-50"
                              : "border-gray-300"
                          }`}
                          required={!uploadedFiles[`dgcaExam_${detail.exam}`]}
                          onChange={handleFile}
                        />
                        <p className="text-sm text-gray-600 mt-1">
                          Only PDF files allowed, less than 2MB
                        </p>
                        {fileErrors[`dgcaExam_${detail.exam}`] && (
                          <p className="text-red-600 text-sm mt-1">
                            {fileErrors[`dgcaExam_${detail.exam}`]}
                          </p>
                        )}
                        {!fileErrors[`dgcaExam_${detail.exam}`] &&
                          renderUploadStatus(`dgcaExam_${detail.exam}`)}
                      </div>
                    </div>
                  </div>
                ))}
                <div className="bg-blue-50 p-4 rounded-lg mt-4">
                  <p className="text-sm text-gray-700">
                    <strong>Note:</strong> As per (
                    <a
                      href="https://www.dgca.gov.in/digigov-portal/Upload?flag=iframeAttachView&attachId=qjWO22wds7BX8Yfa8AvH2A%3D%3D"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline"
                    >
                      DGCA CAR-7, Series B Part-I,
                    </a>
                    ) Point 6.7, for the issuance of SPL, DGCA exam validity
                    should be within a period of 2.5 years.
                  </p>
                  <p className="text-sm text-gray-700 mt-2">
                    <strong>To get Exam Result Date,</strong>
                  </p>
                  <ol className="text-sm text-gray-700 list-decimal ml-6 mt-2">
                    <li>Log in to your eGCA portal</li>
                    <li>Click "CPL" on the left menu</li>
                    <li>Go to the Examination Details</li>
                  </ol>
                  <p className="text-sm text-gray-700 mt-2">
                    <strong>
                      To share the DGCA exam expiry, please follow these steps:
                    </strong>
                  </p>
                  <ol className="text-sm text-gray-700 list-decimal ml-6 mt-2">
                    <li>
                      Log in to your Pariksha Portal (
                      <a
                        href="https://pariksha.dgca.gov.in/home"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:underline"
                      >
                        https://pariksha.dgca.gov.in/home
                      </a>
                      )
                    </li>
                    <li>
                      On the left side, go to view details, then to Candidate
                      Exam History FC
                    </li>
                    <li>Enter your session details and generate a report</li>
                    <li>
                      You will then see an option to "export as PDF", click it
                    </li>
                    <li>You have now downloaded the DGCA examination proof</li>
                  </ol>
                </div>
              </div>
            )}
          </section>

          {/* 8. Additional Documents */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              8. Additional Documents
            </h3>

            {/* GRID START */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Upload RTR */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload RTR<span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="rtrCertificate"
                  ref={registerFileField("rtrCertificate")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.rtrCertificate
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["rtrCertificate"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.rtrCertificate && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.rtrCertificate}
                  </p>
                )}
                {!fileErrors.rtrCertificate && renderUploadStatus("rtrCertificate")}
              </div>

              {/* RTR Validity */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  RTR Validity<span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  name="rtrValidity"
                  value={form.rtrValidity}
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl"
                  required
                  onChange={handleChange}
                />
              </div>

              {/* Upload FRTOL */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload FRTOL<span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="frtolCertificate"
                  ref={registerFileField("frtolCertificate")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.frtolCertificate
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["frtolCertificate"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.frtolCertificate && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.frtolCertificate}
                  </p>
                )}
                {!fileErrors.frtolCertificate && renderUploadStatus("frtolCertificate")}
              </div>

              {/* EMPTY COLUMN — desktop only */}
              <div className="hidden md:block"></div>

              {/* Police Verification Date */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Date of Police Verification (DD/MM/YYYY)
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  name="policeVerificationDate"
                  value={form.policeVerificationDate}
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl"
                  required
                  onChange={handleChange}
                />
              </div>

              {/* Upload Police Verification */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload Police Verification
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="policeVerification"
                  ref={registerFileField("policeVerification")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.policeVerification
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["policeVerification"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.policeVerification && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.policeVerification}
                  </p>
                )}
                {!fileErrors.policeVerification && renderUploadStatus("policeVerification")}
              </div>

              {/* 10th Marksheet */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload 10th Marksheet<span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="marksheet10"
                  ref={registerFileField("marksheet10")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.marksheet10
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["marksheet10"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.marksheet10 && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.marksheet10}
                  </p>
                )}
                {!fileErrors.marksheet10 && renderUploadStatus("marksheet10")}
              </div>

              {/* 12th Marksheet */}
              <div>
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload 12th Marksheet<span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="marksheet12"
                  ref={registerFileField("marksheet12")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.marksheet12
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["marksheet12"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.marksheet12 && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.marksheet12}
                  </p>
                )}
                {!fileErrors.marksheet12 && renderUploadStatus("marksheet12")}
              </div>
            </div>
            {/* GRID END */}
            {/* SPL */}
            <div className="mt-6">
              <label className="block text-lg font-bold text-gray-700 mb-2">
                Do You Have a Student Pilot License (SPL)?
                <span className="text-red-500">*</span>
              </label>
              <div className="flex space-x-6">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="hasSPL"
                    value="Yes"
                    checked={form.hasSPL === "Yes"}
                    className="mr-2"
                    required
                    onChange={handleChange}
                  />
                  Yes
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="hasSPL"
                    value="No"
                    checked={form.hasSPL === "No"}
                    className="mr-2"
                    required
                    onChange={handleChange}
                  />
                  No
                </label>
              </div>

              {form.hasSPL === "Yes" && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4">
                  <div>
                    <label className="block text-lg font-bold text-gray-700 mb-2">
                      Issue Date (DD/MM/YYYY)
                      <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      name="splIssueDate"
                      value={form.splIssueDate}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                  </div>

                  <div>
                    <label className="block text-lg font-bold text-gray-700 mb-2">
                      Validity (DD/MM/YYYY)
                      <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      name="splValidity"
                      value={form.splValidity}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300"
                      required
                      onChange={handleChange}
                    />
                  </div>

                  <div>
                    <label className="block text-lg font-bold text-gray-700 mb-2">
                      Upload SPL<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="file"
                      name="splDocument"
                      ref={registerFileField("splDocument")}
                      accept="application/pdf"
                      className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                        fileErrors.splDocument
                          ? "border-red-400 bg-red-50"
                          : "border-gray-300"
                      }`}
                      required={!uploadedFiles["splDocument"]}
                      onChange={handleFile}
                    />
                    <p className="text-sm text-gray-600 mt-1">
                      Only PDF files allowed, less than 2MB
                    </p>
                    {fileErrors.splDocument && (
                      <p className="text-red-600 text-sm mt-1">
                        {fileErrors.splDocument}
                      </p>
                    )}
                    {!fileErrors.splDocument && renderUploadStatus("splDocument")}
                  </div>
                </div>
              )}
            </div>
            {/* Name Change Section */}
            <div className="mt-6">
              <label className="block text-lg font-bold text-gray-700 mb-2">
                Have You Processed Name Change Certificate?
                <span className="text-red-500">*</span>
              </label>

              <div className="flex space-x-6">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="nameChangeProcessed"
                    value="Yes"
                    checked={form.nameChangeProcessed === "Yes"}
                    className="mr-2"
                    required
                    onChange={handleChange}
                  />
                  Yes
                </label>

                <label className="flex items-center">
                  <input
                    type="radio"
                    name="nameChangeProcessed"
                    value="No"
                    checked={form.nameChangeProcessed === "No"}
                    className="mr-2"
                    required
                    onChange={handleChange}
                  />
                  No
                </label>
              </div>
            </div>

            {form.nameChangeProcessed === "Yes" && (
              <div className="mt-4">
                <label className="block text-lg font-bold text-gray-700 mb-2">
                  Upload Name Change Certificate
                  <span className="text-red-500">*</span>
                </label>
                <input
                  type="file"
                  name="nameChangeCertificate"
                  ref={registerFileField("nameChangeCertificate")}
                  accept="application/pdf"
                  className={`w-full px-4 py-3 border-2 border-dashed rounded-xl focus:ring-2 focus:ring-blue-300 transition-all duration-200 ${
                    fileErrors.nameChangeCertificate
                      ? "border-red-400 bg-red-50"
                      : "border-gray-300"
                  }`}
                  required={!uploadedFiles["nameChangeCertificate"]}
                  onChange={handleFile}
                />
                <p className="text-sm text-gray-600 mt-1">
                  Only PDF files allowed, less than 2MB
                </p>
                {fileErrors.nameChangeCertificate && (
                  <p className="text-red-600 text-sm mt-1">
                    {fileErrors.nameChangeCertificate}
                  </p>
                )}
                {!fileErrors.nameChangeCertificate &&
                  renderUploadStatus("nameChangeCertificate")}
              </div>
            )}
          </section>

          {/* 9. Self Declaration */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              9. Self Declaration
            </h3>
            <div className="bg-yellow-50 border-2 border-yellow-200 rounded-2xl p-6 mb-6">
              <label className="flex items-start mt-4">
                <input
                  type="checkbox"
                  ref={disclaimerRef}
                  checked={disclaimerAccepted}
                  onChange={(e) => setDisclaimerAccepted(e.target.checked)}
                  className="mt-1 mr-3 w-5 h-5 text-blue-500 focus:ring-blue-300 flex-shrink-0"
                  required
                />
                <span className="text-gray-800 font-medium mb-4">
                  <p className="mb-2">
                    I understand and acknowledge that SkyPro Aviation's partner
                    Flying Training Organisations (FTOs) are DGCA-approved and
                    operate in accordance with DGCA training and safety
                    standards. I further understand that flying training
                    involves inherent risks. Having fully understood these
                    risks, I voluntarily undertake sole responsibility for my
                    safety and for any incident or accident that may occur
                    during flight training for license conversion or recency,
                    and I agree that SkyPro Aviation shall not be held
                    responsible or liable in any manner.
                  </p>
                  <p>
                    I further understand and agree that if I fail to perform
                    satisfactorily during any checks, fail to obtain solo
                    release in the first attempt, or if there is any delay
                    arising due to my performance, skill level, preparedness, or
                    competency, then the 7-day commitment and 15-day completion
                    guarantee provided by SkyPro Aviation shall no longer be
                    applicable. Any additional training, time, or costs
                    resulting from such performance-related delays shall be my
                    sole responsibility.<span className="text-red-500">*</span>
                  </p>
                </span>
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block font-bold mb-2">
                    Student Full Name
                  </label>
                  <input
                    type="text"
                    value={form.fullName}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-2">
                    Student Signature (Digital - 300 x 150 pixels)
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="file"
                    name="studentSignature"
                    ref={registerFileField("studentSignature")}
                    accept="image/jpeg, image/jpg"
                    className={`w-full px-4 py-3 border-2 border-dashed rounded-xl ${
                      fileErrors.studentSignature
                        ? "border-red-400 bg-red-50"
                        : "border-gray-300"
                    }`}
                    required={!uploadedFiles["studentSignature"]}
                    onChange={handleFile}
                  />
                  <p className="text-sm text-gray-600 mt-1">
                    Required dimensions: 300 x 150 pixels, JPG/JPEG only, Max
                    2MB
                  </p>
                  <a
                    href="https://www.reduceimages.com/"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="text-blue-600 text-sm mt-1 inline-block hover:underline"
                  >
                    Click Here to Resize Your Signature
                  </a>
                  {fileErrors.studentSignature && (
                    <p className="text-red-600 text-sm mt-1">
                      {fileErrors.studentSignature}
                    </p>
                  )}
                  {!fileErrors.studentSignature &&
                    renderUploadStatus("studentSignature")}
                </div>
                <div className="md:-mt-16">
                  <label className="block font-bold mb-2">Date</label>
                  <input
                    type="text"
                    value={new Date().toLocaleDateString("en-GB")}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 10. How Did You Hear About Us */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              10. How Did You Hear About SkyPro Aviation?
            </h3>
            <input
              name="hearAboutUs"
              value={form.hearAboutUs}
              placeholder="e.g., Social Media, Friend, Website, etc."
              className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300"
              onChange={handleChange}
            />
          </section>

          {/* 11. Additional Remarks */}
          <section className="mb-12">
            <h3
              className="text-2xl font-bold mb-6 pb-3 inline-block border-b-2"
              style={{ color: "#003366", borderColor: "#003366" }}
            >
              11. Additional Remarks
            </h3>
            <textarea
              name="additionalRemarks"
              value={form.additionalRemarks}
              rows={5}
              maxLength={2000}
              placeholder="Anything else you would like us to know (optional)"
              className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-300"
              onChange={handleChange}
            />
            <p className="text-sm text-gray-600 mt-1 text-right">
              {form.additionalRemarks.length}/2000
            </p>
          </section>

          {/* 12. Final Declaration */}
          <section className="mb-8">
            <div className="bg-blue-50 border-2 border-blue-200 rounded-2xl p-6">
              <h3 className="text-xl font-bold text-gray-900 mb-3">
                Declaration
              </h3>
              <label className="flex items-start">
                <input
                  type="checkbox"
                  ref={declarationRef}
                  checked={declarationAccepted}
                  onChange={(e) => setDeclarationAccepted(e.target.checked)}
                  className="mt-1 mr-3 w-5 h-5 text-blue-500 focus:ring-blue-300 flex-shrink-0"
                  required
                />
                <span className="text-gray-800 font-medium mb-4">
                  I confirm that all the information provided above is true and
                  correct to the best of my knowledge. I understand that
                  incomplete or incorrect information may delay my admission and
                  training process.
                  <span className="text-red-500">*</span>
                </span>
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-4">
                <div>
                  <label className="block font-bold mb-2">Candidate Name</label>
                  <input
                    type="text"
                    value={form.fullName}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-2">
                    Signature (Digital - 300 x 150 pixels)
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="file"
                    name="finalSignature"
                    ref={registerFileField("finalSignature")}
                    accept="image/jpeg, image/jpg"
                    className={`w-full px-4 py-3 border-2 border-dashed rounded-xl ${
                      fileErrors.finalSignature
                        ? "border-red-400 bg-red-50"
                        : "border-gray-300"
                    }`}
                    required={!uploadedFiles["finalSignature"]}
                    onChange={handleFile}
                  />
                  <p className="text-sm text-gray-600 mt-1">
                    Required dimensions: 300 x 150 pixels, JPG/JPEG only, Max
                    2MB
                  </p>
                  <a
                    href="https://www.reduceimages.com/"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="text-blue-600 text-sm mt-1 inline-block hover:underline"
                  >
                    Click Here to Resize Your Signature
                  </a>
                  {fileErrors.finalSignature && (
                    <p className="text-red-600 text-sm mt-1">
                      {fileErrors.finalSignature}
                    </p>
                  )}
                  {!fileErrors.finalSignature &&
                    renderUploadStatus("finalSignature")}
                </div>
                <div className="md:-mt-16">
                  <label className="block font-bold mb-2">Date</label>
                  <input
                    type="text"
                    value={new Date().toLocaleDateString("en-GB")}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-100"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* reCAPTCHA (disabled) */}
          
          <section className="mb-8">
            <div ref={recaptchaRef} className="flex justify-center">
              <ReCAPTCHA
                sitekey={RECAPTCHA_SITE_KEY}
                onChange={setRecaptchaToken}
              />
            </div>
          </section>
         

          </fieldset>

          {/* Submit Button */}
          <button
            type="submit"
            disabled={
              loading ||
              !disclaimerAccepted ||
              !declarationAccepted
              || !recaptchaToken
            }
            className="w-full bg-[#003366] hover:bg-black disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-bold py-4 px-8 rounded-2xl text-xl shadow-xl hover:shadow-2xl transition-all duration-300 focus:ring-4 focus:ring-blue-500"
          >
            {loading ? "Submitting..." : "Submit Application"}
          </button>
        </form>
      </div>
      <ThankYouPopup
        isOpen={showThankYouPopup}
        onClose={() => setShowThankYouPopup(false)}
      />
    </div>
  );
}
