/**
 * FileDrop - temporary personal file sharing on Google Drive.
 * Files go straight from the browser to Drive (resumable, chunked),
 * so large files work. Apps Script only creates the folder and the share link.
 */
const FOLDER_NAME = 'FileDrop';

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('FileDrop')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getFolder_() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

// Called by the page before uploading. The token belongs to the person using
// the app (deploy as "User accessing the web app"), never to the owner.
function getUploadContext() {
  return {
    token: ScriptApp.getOAuthToken(),
    folderId: getFolder_().getId(),
    user: Session.getActiveUser().getEmail()
  };
}

// Called after the upload finishes: makes the file link-shareable.
function makeShareLink(fileId, days) {
  const file = DriveApp.getFileById(fileId);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  if (days > 0) {
    const expires = new Date(Date.now() + days * 86400000);
    file.setDescription('expires:' + expires.toISOString());
  }
  return fileInfo_(file);
}

function listFiles() {
  const out = [];
  const it = getFolder_().getFiles();
  while (it.hasNext()) out.push(fileInfo_(it.next()));
  return out.sort((a, b) => b.created - a.created).slice(0, 20);
}

function deleteFile(fileId) {
  DriveApp.getFileById(fileId).setTrashed(true);
}

function fileInfo_(file) {
  const id = file.getId();
  return {
    id: id,
    name: file.getName(),
    size: file.getSize(),
    created: file.getDateCreated().getTime(),
    url: file.getUrl(),
    download: 'https://drive.google.com/uc?export=download&id=' + id,
    expires: (file.getDescription() || '').replace('expires:', '')
  };
}

// Run once manually (setupCleanup) to auto-trash expired files every day.
function setupCleanup() {
  ScriptApp.newTrigger('cleanupExpired').timeBased().everyDays(1).atHour(3).create();
}

function cleanupExpired() {
  const now = Date.now();
  const it = getFolder_().getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const d = f.getDescription() || '';
    if (d.indexOf('expires:') === 0 && new Date(d.slice(8)).getTime() < now) f.setTrashed(true);
  }
}
