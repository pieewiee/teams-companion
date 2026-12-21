// Only accept desktop requests for workbooks hosted on SharePoint Online.
// Keep URL escapes intact, especially %23 in filenames and signed query values.
function workbookUrl(value) {
  if (typeof value !== "string" || value.length > 8192 || !/^https:\/\//i.test(value) ||
      /[\x00-\x1f\x7f\\|"]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.port || url.username || url.password || !/^[a-z0-9-]+\.sharepoint\.com$/.test(url.hostname)) return null;
    const file = decodeURIComponent(url.pathname.split("/").pop());
    if (!/\.xlsx$/i.test(file) || /[\x00-\x1f\\\/|"]/.test(file)) return null;
    return url.href;
  } catch { return null; }
}

function excelRequest(link) {
  const match = /^ms-excel:(ofe|ofv)(?:\||%7c)u(?:\||%7c)(.+)$/i.exec(link);
  if (!match) return null;
  let target = match[2];
  if (/^https%3a/i.test(target)) {
    try { target = decodeURIComponent(target); } catch { return null; }
  }
  const url = workbookUrl(target);
  return url && { url, readOnly: match[1].toLowerCase() === "ofv" };
}

module.exports = { workbookUrl, excelRequest };
