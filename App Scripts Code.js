function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const folderId = "1ZE2h_yFNIP7TqLMbTd1z2viYb7S44gV0"; //folder ID
    const folder = DriveApp.getFolderById(folderId);

    // Month subfolder
    const monthName = data.month; // "2026-03"
    let monthFolder;
    const monthFolders = folder.getFoldersByName(monthName);
    if (monthFolders.hasNext()) {
      monthFolder = monthFolders.next();
    } else {
      monthFolder = folder.createFolder(monthName);
    }

    // Student subfolder
    const studentName = data.studentName;
    let studentFolder;
    const studentFolders = monthFolder.getFoldersByName(studentName);
    if (studentFolders.hasNext()) {
      studentFolder = studentFolders.next();
    } else {
      studentFolder = monthFolder.createFolder(studentName);
    }

    // PDF save karo
    const pdfBytes = Utilities.base64Decode(data.fileBase64);
    const blob = Utilities.newBlob(pdfBytes, "application/pdf", data.fileName);
    const file = studentFolder.createFile(blob);

    // Also return the destination folder so the backend can record a link
    // to the folder (which holds both the Conversion and Documents PDFs)
    // rather than to a single file.
    const destFolderId = studentFolder.getId();

    return ContentService
      .createTextOutput(JSON.stringify({
        success: true,
        fileId: file.getId(),
        folderId: destFolderId,
        folderUrl: "https://drive.google.com/drive/folders/" + destFolderId
      }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ success: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}