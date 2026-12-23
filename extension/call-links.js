// Shared by Electron and the isolated content script. Never infer a call from
// keywords in a message, the query string of a chat link, or another host.
function teamsWebLink(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value.replace(/^msteams:(?=https:\/\/)/i, "")
                             .replace(/^msteams:\/{0,3}(?=(?:l|meet|v2|lm)\/)/i, "https://teams.microsoft.com/")
                             .replace(/^msteams:\/\//i, "https://"));
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    if (url.hostname === "teams.live.com") return url;
    return /^(?:[a-z0-9-]+\.)*teams\.(?:microsoft\.com|cloud\.microsoft)$/.test(url.hostname) ? url : null;
  } catch { return null; }
}

function teamsCallLink(value) {
  let url = teamsWebLink(value);
  if (!url) return null;
  if (url.pathname === "/dl/launcher/launcher.html") {
    const target = url.searchParams.get("url");
    if (!target) return null;
    url = teamsWebLink(target.startsWith("/") ? url.origin + target : target);
    if (!url) return null;
  }
  const route = /^\/_?\/?$/.test(url.pathname) && url.hash.startsWith("#/") ? url.hash.slice(1).split("?")[0] : url.pathname;
  return /^\/(?:(?:v2|lm)\/)?(?:l\/(?:meetup-join|meetnow-join|call)|meet)\/[^/]+/i.test(route) ? url.href : null;
}

if (typeof window === "undefined") module.exports = { teamsWebLink, teamsCallLink };
