/**
 * Media validation — the single gate every uploaded byte passes through.
 *
 * Guarantees:
 *  - type decided by magic bytes (client Content-Type is never trusted; SVG rejected),
 *  - images are fully decoded and re-encoded by sharp (truncated/corrupt files fail the
 *    encode; EXIF/ICC metadata is stripped by default, so no hidden payload survives),
 *  - dimension / pixel / animation caps are checked from headers BEFORE pixel decoding
 *    (decompression-bomb guard), and animated formats are re-verified frame-for-frame
 *    after normalisation so an animation is never silently flattened,
 *  - PDFs are opened with the maintained pdf.js parser (structural proof), scanned for
 *    active-content markers as defence in depth, and stored byte-identical,
 *  - ownership invariants are enforced for every MediaAsset row.
 */
import sharp, { type Metadata } from 'sharp';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** All limits live here so routes and checks read the same numbers. */
export const MEDIA_CAPS = {
  maxImageBytes: 5 * 1024 * 1024, // 5 MB per image
  maxDocumentBytes: 10 * 1024 * 1024, // 10 MB per PDF
  maxImageSide: 12_000, // px per side
  maxImagePixels: 40_000_000, // 40 MP decompression-bomb cap
  maxAnimatedFrames: 200,
  maxPdfPages: 500,
  minPdfBytes: 1_024,
  maxAltLength: 200,
  maxFilenameLength: 120,
  // Anonymous registration flow (approved limits).
  maxFilesPerApplication: 6,
  maxApplicationBytes: 40 * 1024 * 1024,
  // Vendor media library (bounded per shop; see report decisions).
  maxFilesPerShop: 500,
  maxShopBytes: 500 * 1024 * 1024,
  maxFilesPerVendorRequest: 10,
} as const;

export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export const DOCUMENT_MIMES = [...IMAGE_MIMES, 'application/pdf'] as const;
export const APPLICATION_ROLES = ['logo', 'cover', 'document'] as const;
export type ApplicationRole = (typeof APPLICATION_ROLES)[number];

/** Safe file extensions for server-generated object keys (never client input). */
export const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

/** A validation failure the routes answer with 422 and a safe message. */
export class MediaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaValidationError';
  }
}

/** Decides the type from magic bytes. Unknown types (incl. SVG) return null. */
export function sniffMime(input: Uint8Array): string | null {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 6) {
    const sig = b.subarray(0, 6).toString('latin1');
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif';
  }
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  // The PDF header may sit anywhere in the first 1024 bytes (PDF 32000-1 §7.5.2).
  if (b.length >= 5 && b.subarray(0, 1024).toString('latin1').includes('%PDF-')) return 'application/pdf';
  return null;
}

/** Metadata-only filename cleanup: no path components, no control chars, bounded length. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, MEDIA_CAPS.maxFilenameLength);
  return cleaned || 'file';
}

export type ValidatedImage = {
  mime: (typeof IMAGE_MIMES)[number];
  width: number;
  height: number;
  frames: number;
  /** Normalised, metadata-stripped bytes — this is exactly what gets stored. */
  data: Buffer;
};

const SHARP_FORMATS: Record<string, (typeof IMAGE_MIMES)[number]> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/**
 * Full image pipeline: sniff → header caps → full decode + re-encode (normalise) →
 * verify the output kept its dimensions and frame count. Throws MediaValidationError.
 */
export async function validateImage(input: Uint8Array): Promise<ValidatedImage> {
  const sniffed = sniffMime(input);
  if (!sniffed || sniffed === 'application/pdf') {
    throw new MediaValidationError('Only JPEG, PNG, WebP or GIF images are accepted.');
  }
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length === 0) throw new MediaValidationError('The file is empty.');

  let meta: Metadata;
  try {
    // Header read only (no pixel decode), so the explicit caps below produce precise
    // errors; the hard limitInputPixels stays on the decode/normalise step.
    meta = await sharp(buf, { limitInputPixels: false, animated: true }).metadata();
  } catch {
    throw new MediaValidationError('The image could not be read (corrupt or unsupported).');
  }
  const format = meta.format ? SHARP_FORMATS[meta.format] : undefined;
  if (!format || format !== sniffed) {
    throw new MediaValidationError('The file contents do not match an accepted image type.');
  }
  const frames = meta.pages ?? 1;
  const width = meta.width ?? 0;
  const height = meta.pageHeight ?? meta.height ?? 0;
  if (!width || !height) throw new MediaValidationError('The image has no readable dimensions.');
  if (width > MEDIA_CAPS.maxImageSide || height > MEDIA_CAPS.maxImageSide) {
    throw new MediaValidationError(`Images may be at most ${MEDIA_CAPS.maxImageSide} pixels on each side.`);
  }
  if (width * height > MEDIA_CAPS.maxImagePixels) {
    throw new MediaValidationError('The image has too many pixels to process safely.');
  }
  if (frames > MEDIA_CAPS.maxAnimatedFrames) {
    throw new MediaValidationError(`Animated images may have at most ${MEDIA_CAPS.maxAnimatedFrames} frames.`);
  }

  // Normalise: full decode happens here, so truncated files throw; sharp strips all
  // metadata by default (EXIF/ICC/XMP never reach storage). rotate() bakes EXIF
  // orientation into the pixels first so the visual result is unchanged.
  let data: Buffer;
  try {
    const src = sharp(buf, { limitInputPixels: MEDIA_CAPS.maxImagePixels, animated: frames > 1 });
    if (format === 'image/jpeg') data = await src.rotate().jpeg({ quality: 88 }).toBuffer();
    else if (format === 'image/png') data = await src.png({ compressionLevel: 9 }).toBuffer();
    else if (format === 'image/webp') data = await src.webp({ quality: 88, effort: 4 }).toBuffer();
    else data = await src.gif({ effort: 3 }).toBuffer();
  } catch {
    throw new MediaValidationError('The image is corrupt or incomplete.');
  }

  // Verify the stored bytes: same format, same frame count (never silently flattened),
  // same per-frame dimensions.
  let out: Metadata;
  try {
    out = await sharp(data, { limitInputPixels: MEDIA_CAPS.maxImagePixels, animated: true }).metadata();
  } catch {
    throw new MediaValidationError('The image failed verification after processing.');
  }
  if ((out.pages ?? 1) !== frames) {
    throw new MediaValidationError('Animation could not be preserved; animated images are rejected rather than altered.');
  }
  const outW = out.width ?? 0;
  const outH = out.pageHeight ?? out.height ?? 0;
  const swap = format === 'image/jpeg' && (meta.orientation ?? 1) >= 5; // EXIF rotation swaps sides
  const expectW = swap ? height : width;
  const expectH = swap ? width : height;
  if (outW !== expectW || outH !== expectH) {
    throw new MediaValidationError('Image dimensions changed unexpectedly during processing.');
  }
  return { mime: format, width: outW, height: outH, frames, data };
}

export type ValidatedPdf = { mime: 'application/pdf'; data: Buffer; pages: number };

const PDF_ACTIVE_CONTENT = /\/(JavaScript|JS|OpenAction|Launch|EmbeddedFile|RichMedia)\b/;

/**
 * PDF policy: opened with pdf.js (maintained parser — structural proof the file is a
 * well-formed, unencrypted document), active-content markers rejected as defence in
 * depth, stored byte-identical. PDFs are never rendered or converted by the app.
 */
export async function validatePdf(input: Uint8Array): Promise<ValidatedPdf> {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < MEDIA_CAPS.minPdfBytes) throw new MediaValidationError('The PDF file is too small or empty.');
  const head = buf.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF-')) throw new MediaValidationError('The file is not a PDF document.');
  const tail = buf.subarray(Math.max(0, buf.length - 2048)).toString('latin1');
  if (!tail.includes('%%EOF')) throw new MediaValidationError('The PDF is truncated or incomplete.');
  if (PDF_ACTIVE_CONTENT.test(buf.toString('latin1'))) {
    throw new MediaValidationError('PDFs with active content (scripts, embedded files, auto-actions) are not accepted.');
  }

  let pages = 0;
  const task = getDocument({
    data: new Uint8Array(buf), // copy: pdf.js may detach the buffer
    useSystemFonts: false,
    disableAutoFetch: true,
    disableFontFace: true,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    pages = doc.numPages;
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    if (name === 'PasswordException') throw new MediaValidationError('Password-protected PDFs are not accepted.');
    // Server-side diagnostic only (no file contents): pdf.js failures under the
    // Next runtime would otherwise be indistinguishable from a malformed file.
    console.error('[media] pdf parse failed:', name, e instanceof Error ? e.message : String(e));
    throw new MediaValidationError('The PDF is malformed or could not be parsed.');
  } finally {
    await task.destroy().catch(() => {});
  }
  if (pages < 1) throw new MediaValidationError('The PDF has no pages.');
  if (pages > MEDIA_CAPS.maxPdfPages) {
    throw new MediaValidationError(`PDFs may have at most ${MEDIA_CAPS.maxPdfPages} pages.`);
  }
  return { mime: 'application/pdf', data: buf, pages };
}

/** Validates a raw upload against the allowed document types (dispatch on sniffed type). */
export async function validateUpload(
  input: Uint8Array,
): Promise<{ mime: string; width: number | null; height: number | null; data: Buffer }> {
  const sniffed = sniffMime(input);
  if (!sniffed) throw new MediaValidationError('Unsupported file type. Images (JPEG, PNG, WebP, GIF) and PDFs are accepted.');
  if (sniffed === 'application/pdf') {
    const pdf = await validatePdf(input);
    return { mime: pdf.mime, width: null, height: null, data: pdf.data };
  }
  const img = await validateImage(input);
  return { mime: img.mime, width: img.width, height: img.height, data: img.data };
}

export type MediaOwnership = {
  bucket: string;
  shopId: string | null;
  shopApplicationId: string | null;
  uploadedBy: string | null;
  role: string | null;
  url: string | null;
};

/**
 * Ownership invariants for a MediaAsset row (insert-time guard):
 *  - uploadedBy IS NULL <=> shopApplicationId IS NOT NULL (anonymous = application upload),
 *  - documents: application-owned, never shop-owned, always role-tagged, never public,
 *  - public media: either a user upload or an approved shop's promoted asset, always has a URL.
 * Returns an error message, or null when the row is consistent.
 */
export function ownershipError(a: MediaOwnership): string | null {
  const anonymous = a.uploadedBy === null;
  if (anonymous !== (a.shopApplicationId !== null)) {
    return 'uploadedBy and shopApplicationId must be set together (anonymous uploads belong to an application).';
  }
  if (a.role !== null && !(APPLICATION_ROLES as readonly string[]).includes(a.role)) {
    return `Unknown media role "${a.role}".`;
  }
  if (a.bucket === 'documents') {
    if (!a.shopApplicationId) return 'Document assets require a shopApplicationId.';
    if (a.shopId) return 'Document assets must not belong to a shop before promotion.';
    if (!a.role) return 'Document assets require a role (logo, cover or document).';
    if (a.url !== null) return 'Document assets must not carry a public URL.';
    if (a.role === 'document' && a.uploadedBy) return 'Documents are only uploaded by the application owner.';
    return null;
  }
  if (a.bucket === 'media') {
    if (!a.url) return 'Public media requires a URL.';
    if (a.shopApplicationId) {
      // Promoted copy of an application logo/cover.
      if (!a.shopId) return 'Promoted media must belong to the approved shop.';
      if (a.role === 'document') return 'Documents are never promoted into public media.';
      return null;
    }
    if (!a.uploadedBy) return 'Public media must have an uploader or an application provenance.';
    if (a.role) return 'Ordinary uploads do not carry an application role.';
    return null;
  }
  return `Unknown bucket "${a.bucket}".`;
}
