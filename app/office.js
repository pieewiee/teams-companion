// Only accept desktop requests for Office files hosted on SharePoint Online.
// Keep URL escapes intact, especially %23 in filenames and signed query values.
// The launcher (ms365 open-uri) checks the same rules again.
const APPS = { word: ["Word", /\.(docx?|docm|dotx?|dotm|rtf)$/i], excel: ["Excel", /\.(xls[xmb]?|xlt[xm]?|csv)$/i],
  powerpoint: ["PowerPoint", /\.(pp[ts][xm]?|pot[xm]?)$/i] };
function officeFile(value) {
  if (typeof value !== "string" || value.length > 8000 || !/^https:\/\//i.test(value) ||
      /[\x00-\x1f\x7f\\|"]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.port || url.username || url.password || !/^[a-z0-9-]+\.sharepoint\.com$/.test(url.hostname)) return null;
    const file = decodeURIComponent(url.pathname.split("/").pop());
    const app = Object.keys(APPS).find(key => APPS[key][1].test(file));
    if (!app || /[\x00-\x1f\\\/|"]/.test(file)) return null;
    return { app, name: APPS[app][0], url: url.href, link: `ms-${app}:ofe|u|${url.href}` };
  } catch { return null; }
}

const isOfficeLink = link => /^ms-(word|excel|powerpoint):/i.test(link);
function officeRequest(link) {
  const match = /^ms-(word|excel|powerpoint):(ofe|ofv)(?:\||%7c)u(?:\||%7c)(.+)$/i.exec(link);
  if (!match) return null;
  let target = match[3];
  if (/^https%3a/i.test(target)) {
    try { target = decodeURIComponent(target); } catch { return null; }
  }
  const file = officeFile(target);
  if (!file || file.app !== match[1].toLowerCase()) return null;
  return { ...file, link: file.link.replace(":ofe|", `:${match[2].toLowerCase()}|`) };
}

module.exports = { officeFile, officeRequest, isOfficeLink };
