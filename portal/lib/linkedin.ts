/** Cleans a LinkedIn URL typed or pasted by Trey. Returns null for anything
 *  that isn't a linkedin.com address, so only real LinkedIn links are shown. */
export function normalizeLinkedIn(raw: string | null | undefined): string | null {
  let s = (raw || "").trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  return `https://www.linkedin.com${url.pathname.replace(/\/+$/, "")}`;
}

export function isLinkedIn(url: string | null | undefined): url is string {
  return !!url && /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(url);
}
