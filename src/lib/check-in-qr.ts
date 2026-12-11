import qrcode from "qrcode-generator";

// QR check-in codes. A code is the signed check-in token "<registration id>.<signature>" (src/lib/email/links.server.ts);
// it is drawn here (an SVG on the registration page, a GIF in emails) and read back by the attendees page's scanner.
// Drawing and reading need no secret: only the server can make or verify a code.

const TOKEN = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{32})/i;

function make(text: string) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr;
}

/** A scalable SVG of the code (black on white, with the quiet zone). */
export function checkInQrSvg(code: string): string {
  return make(code).createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}

/** The code as GIF bytes, for the image link in HTML emails (email clients do not show SVG). */
export function checkInQrGif(code: string): Uint8Array<ArrayBuffer> {
  const url = make(code).createDataURL(8, 4);
  const base64 = url.slice(url.indexOf(",") + 1);
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** The check-in code inside scanned or typed text (spaces and a surrounding URL are ignored), or null. */
export function extractCheckInCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = TOKEN.exec(text.replace(/\s+/g, ""));
  if (!m?.[1]) return null;
  const [id, sig] = m[1].split(".");
  return `${id!.toLowerCase()}.${sig}`;
}
