import "server-only";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";

/** Stamps every page with the viewer's name, email and the time, diagonally
 *  across the page and along the bottom edge. Throws if the PDF can't be read
 *  (for example password-protected files), so NDA files are never served
 *  without a watermark. */
// The standard PDF fonts only cover Latin-1, so other characters become "?".
const latin1 = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

export async function watermarkPdf(bytes: Uint8Array, whoRaw: string, emailRaw: string): Promise<Uint8Array> {
  const who = latin1(whoRaw);
  const email = latin1(emailRaw);
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const small = await pdf.embedFont(StandardFonts.Helvetica);
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const big = `CONFIDENTIAL · ${who}`;
  const line = `Confidential. Provided to ${who} (${email}) on ${stamp}. Do not distribute.`;
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.max(18, Math.min(width, height) / 14);
    const textWidth = font.widthOfTextAtSize(big, size);
    const angle = Math.atan2(height, width);
    const cx = width / 2 - (Math.cos(angle) * textWidth) / 2;
    const cy = height / 2 - (Math.sin(angle) * textWidth) / 2;
    page.drawText(big, {
      x: cx, y: cy, size, font, rotate: degrees((angle * 180) / Math.PI),
      color: rgb(0.75, 0.1, 0.1), opacity: 0.14,
    });
    const s = Math.max(6, Math.min(8, width / 80));
    page.drawText(line, { x: 18, y: 10, size: s, font: small, color: rgb(0.45, 0.1, 0.1), opacity: 0.8 });
  }
  pdf.setTitle(`Confidential — ${who}`);
  return pdf.save();
}
