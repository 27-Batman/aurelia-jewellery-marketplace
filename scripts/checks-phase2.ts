/* Phase 2 unit checks: storage config validation, endpoint construction, magic-byte
   sniffing, filename sanitisation, image validation (truncation, bombs, dimensions,
   animation, EXIF stripping), PDF policy (parser, truncation, active content,
   encryption), ownership invariants, approved-cap drift guard, and the F4 animated
   round-trip probe. Pure functions + in-memory fixtures only — no database, no HTTP,
   no dependence on .env.local. Run: npx tsx scripts/checks-phase2.ts */
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import {
  bucketAdminUrl,
  listUrl,
  objectUrl,
  publicObjectUrl,
  resolveStorageConfig,
  StorageConfigError,
} from '../src/lib/storage';
import {
  MEDIA_CAPS,
  MediaValidationError,
  ownershipError,
  sanitizeFilename,
  sniffMime,
  validateImage,
  validatePdf,
  validateUpload,
  type MediaOwnership,
} from '../src/lib/media';

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];
const check = (name: string, ok: boolean, detail = '') => results.push({ name, ok, detail });

const ENV_OK = { SUPABASE_STORAGE_URL: 'https://ref123.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key-value' };

async function expectMediaError(name: string, fn: () => Promise<unknown>, match?: RegExp) {
  try {
    await fn();
    check(name, false, 'accepted but should have been rejected');
  } catch (e) {
    const isMedia = e instanceof MediaValidationError;
    const msg = e instanceof Error ? e.message : String(e);
    check(name, isMedia && (!match || match.test(msg)), isMedia ? msg : `wrong error type: ${msg}`);
  }
}

function makeSolidPng(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 90, b: 60 } } })
    .png()
    .toBuffer();
}

/** Patches a PNG's IHDR width/height (with a correct CRC) to fake a huge header. */
function patchPngIhdr(png: Buffer, width: number, height: number): Buffer {
  const out = Buffer.from(png);
  out.writeUInt32BE(width, 16);
  out.writeUInt32BE(height, 20);
  // IHDR CRC covers bytes 12..29 (type + 13-byte data) and lives at offset 29.
  const crc = crc32(out.subarray(12, 29));
  out.writeUInt32BE(crc >>> 0, 29);
  return out;
}

let crcTable: Uint32Array | null = null;
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a structurally valid 1-page PDF (>= 1024 bytes) with correct xref offsets. */
function buildPdf(objectBodies: string[], opts: { trailerExtra?: string; withEof?: boolean; inject?: string } = {}): Buffer {
  let body = '%PDF-1.4\n';
  body += `% ${'p'.repeat(1100)}\n`;
  if (opts.inject) body = body.replace('% ', `% ${opts.inject} `);
  const offsets: number[] = [];
  objectBodies.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj ${o} endobj\n`;
  });
  const startxref = body.length;
  body += `xref\n0 ${objectBodies.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) body += `${String(o).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objectBodies.length + 1} /Root 1 0 R${opts.trailerExtra ?? ''} >>\nstartxref\n${startxref}\n`;
  if (opts.withEof !== false) body += '%%EOF\n';
  return Buffer.from(body, 'latin1');
}

const PDF_OBJECTS = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
];

/** A 3-frame animated GIF/WebP built from raw frames (used by validation + F4 probe). */
async function makeAnimated(format: 'gif' | 'webp', frames = 3, size = 16): Promise<Buffer> {
  const ch = 3;
  const strip = Buffer.alloc(size * size * frames * ch);
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
  for (let f = 0; f < frames; f++) {
    const c = colors[f % colors.length];
    for (let i = 0; i < size * size; i++) {
      const o = (f * size * size + i) * ch;
      strip[o] = c[0];
      strip[o + 1] = c[1];
      strip[o + 2] = c[2];
    }
  }
  const src = sharp(strip, { raw: { width: size, height: size * frames, channels: ch, pageHeight: size } });
  return format === 'gif' ? src.gif({ loop: 0 }).toBuffer() : src.webp().toBuffer();
}

async function main() {
  // --- A. storage configuration (synthetic env only) --------------------------
  try {
    const cfg = resolveStorageConfig(ENV_OK);
    check('config: valid https origin accepted', cfg.origin === 'https://ref123.supabase.co', cfg.origin);
    check('config: default bucket ids', cfg.mediaBucket === 'aurelia-media' && cfg.docsBucket === 'aurelia-documents', `${cfg.mediaBucket}/${cfg.docsBucket}`);
  } catch (e) {
    check('config: valid https origin accepted', false, String(e));
  }
  try {
    const cfg = resolveStorageConfig({ ...ENV_OK, SUPABASE_STORAGE_URL: 'https://ref123.supabase.co/' });
    check('config: trailing slash is tolerated', cfg.origin === 'https://ref123.supabase.co', cfg.origin);
  } catch (e) {
    check('config: trailing slash is tolerated', false, String(e));
  }
  const rejects = [
    ['missing URL', { SUPABASE_SERVICE_ROLE_KEY: 'k' }],
    ['garbage URL', { SUPABASE_STORAGE_URL: 'not a url', SUPABASE_SERVICE_ROLE_KEY: 'k' }],
    ['http on public host', { SUPABASE_STORAGE_URL: 'http://ref123.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' }],
    ['path on origin', { SUPABASE_STORAGE_URL: 'https://ref123.supabase.co/storage/v1', SUPABASE_SERVICE_ROLE_KEY: 'k' }],
    ['query string', { SUPABASE_STORAGE_URL: 'https://ref123.supabase.co?x=1', SUPABASE_SERVICE_ROLE_KEY: 'k' }],
    ['missing service key', { SUPABASE_STORAGE_URL: 'https://ref123.supabase.co' }],
  ] as [string, Record<string, string | undefined>][];
  for (const [label, env] of rejects) {
    let threw = false;
    try {
      resolveStorageConfig(env);
    } catch (e) {
      threw = e instanceof StorageConfigError;
    }
    check(`config: rejects ${label}`, threw);
  }
  try {
    const cfg = resolveStorageConfig({ SUPABASE_STORAGE_URL: 'http://localhost:54321', SUPABASE_SERVICE_ROLE_KEY: 'k' });
    check('config: allows http for localhost (local Supabase)', cfg.origin === 'http://localhost:54321', cfg.origin);
  } catch (e) {
    check('config: allows http for localhost (local Supabase)', false, String(e));
  }
  try {
    const cfg = resolveStorageConfig({ SUPABASE_STORAGE_URL: 'https://ref.supabase.co' }, { requireKey: false });
    check('config: requireKey=false skips the key check', cfg.serviceKey === '');
  } catch (e) {
    check('config: requireKey=false skips the key check', false, String(e));
  }
  try {
    const cfg = resolveStorageConfig({ ...ENV_OK, SUPABASE_STORAGE_BUCKET: 'other-media', SUPABASE_STORAGE_DOCS_BUCKET: 'other-docs' });
    check('config: bucket overrides honoured', cfg.mediaBucket === 'other-media' && cfg.docsBucket === 'other-docs', `${cfg.mediaBucket}/${cfg.docsBucket}`);
  } catch (e) {
    check('config: bucket overrides honoured', false, String(e));
  }

  // --- B. endpoint construction ---------------------------------------------
  const cfg = resolveStorageConfig(ENV_OK);
  check(
    'endpoints: object URL shape + path encoding',
    objectUrl(cfg, 'aurelia-media', 'media/x 1.png') === 'https://ref123.supabase.co/storage/v1/object/aurelia-media/media/x%201.png',
    objectUrl(cfg, 'aurelia-media', 'media/x 1.png'),
  );
  check(
    'endpoints: public object URL shape',
    publicObjectUrl(cfg, 'aurelia-media', 'media/a.png') === 'https://ref123.supabase.co/storage/v1/object/public/aurelia-media/media/a.png',
    publicObjectUrl(cfg, 'aurelia-media', 'media/a.png'),
  );
  check('endpoints: list URL shape', listUrl(cfg, 'aurelia-documents') === 'https://ref123.supabase.co/storage/v1/object/list/aurelia-documents', listUrl(cfg, 'aurelia-documents'));
  check('endpoints: bucket admin URL shape', bucketAdminUrl(cfg) === 'https://ref123.supabase.co/storage/v1/bucket', bucketAdminUrl(cfg));

  // --- C. magic-byte sniffing ------------------------------------------------
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
  const png = await makeSolidPng(8, 8);
  const gif = await makeAnimated('gif');
  const webp = await makeAnimated('webp');
  const pdf = buildPdf(PDF_OBJECTS);
  check('sniff: JPEG magic', sniffMime(jpeg) === 'image/jpeg', String(sniffMime(jpeg)));
  check('sniff: PNG magic', sniffMime(png) === 'image/png', String(sniffMime(png)));
  check('sniff: GIF magic', sniffMime(gif) === 'image/gif', String(sniffMime(gif)));
  check('sniff: WebP magic', sniffMime(webp) === 'image/webp', String(sniffMime(webp)));
  check('sniff: PDF magic', sniffMime(pdf) === 'application/pdf', String(sniffMime(pdf)));
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
  check('sniff: SVG rejected', sniffMime(svg) === null, String(sniffMime(svg)));
  const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
  check('sniff: executable rejected', sniffMime(exe) === null, String(sniffMime(exe)));
  check('sniff: empty rejected', sniffMime(new Uint8Array(0)) === null);
  const farPdf = Buffer.concat([Buffer.alloc(2000, 0x41), Buffer.from('%PDF-1.4')]);
  check('sniff: PDF header beyond 1024 bytes rejected', sniffMime(farPdf) === null, String(sniffMime(farPdf)));

  // --- D. filename sanitisation ---------------------------------------------
  check('filename: strips path traversal', sanitizeFilename('../../etc/passwd') === 'passwd', sanitizeFilename('../../etc/passwd'));
  check('filename: strips windows paths', sanitizeFilename('C:\\Users\\x\\logo.png') === 'logo.png', sanitizeFilename('C:\\Users\\x\\logo.png'));
  check('filename: removes control characters', !/[\u0000-\u001f]/.test(sanitizeFilename('a\u0000b\u001fc.png')), JSON.stringify(sanitizeFilename('a\u0000b\u001fc.png')));
  check('filename: length capped', sanitizeFilename(`${'x'.repeat(500)}.png`).length <= MEDIA_CAPS.maxFilenameLength, String(sanitizeFilename(`${'x'.repeat(500)}.png`).length));
  check('filename: empty becomes "file"', sanitizeFilename('...') === 'file', sanitizeFilename('...'));
  check('filename: hidden files lose the dot', sanitizeFilename('.env') === 'env', sanitizeFilename('.env'));

  // --- E. ownership invariants ----------------------------------------------
  const docOk: MediaOwnership = { bucket: 'documents', shopId: null, shopApplicationId: 'app1', uploadedBy: null, role: 'document', url: null };
  check('ownership: valid document accepted', ownershipError(docOk) === null, ownershipError(docOk) ?? '');
  const promotedOk: MediaOwnership = { bucket: 'media', shopId: 'shop1', shopApplicationId: 'app1', uploadedBy: null, role: 'logo', url: 'https://x/y.png' };
  check('ownership: valid promoted asset accepted', ownershipError(promotedOk) === null, ownershipError(promotedOk) ?? '');
  const vendorOk: MediaOwnership = { bucket: 'media', shopId: 'shop1', shopApplicationId: null, uploadedBy: 'user1', role: null, url: 'https://x/y.png' };
  check('ownership: valid vendor upload accepted', ownershipError(vendorOk) === null, ownershipError(vendorOk) ?? '');
  const adminOk: MediaOwnership = { bucket: 'media', shopId: null, shopApplicationId: null, uploadedBy: 'admin1', role: null, url: 'https://x/y.png' };
  check('ownership: valid admin upload accepted', ownershipError(adminOk) === null, ownershipError(adminOk) ?? '');
  const violations: [string, MediaOwnership][] = [
    ['anonymous without application', { ...docOk, shopApplicationId: null }],
    ['user without application but uploadedBy null', { ...docOk, uploadedBy: null, shopApplicationId: null, bucket: 'media', url: 'https://x/y.png', role: null }],
    ['document with shopId', { ...docOk, shopId: 'shop1' }],
    ['document with public url', { ...docOk, url: 'https://x/y.png' }],
    ['document without role', { ...docOk, role: null }],
    ['media without url', { ...vendorOk, url: null }],
    ['promoted without shop', { ...promotedOk, shopId: null }],
    ['promoted document role', { ...promotedOk, role: 'document' }],
    ['vendor upload without uploader', { ...vendorOk, uploadedBy: null }],
    ['unknown bucket', { ...vendorOk, bucket: 'vault' }],
    ['unknown role', { ...docOk, role: 'sticker' }],
  ];
  for (const [label, asset] of violations) {
    const err = ownershipError(asset);
    check(`ownership: rejects ${label}`, err !== null, err ?? 'accepted');
  }

  // --- F. image validation ---------------------------------------------------
  const jpegWithExif = await sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 9, g: 9, b: 9 } } })
    .withExif({ IFD0: { Copyright: 'SECRET-EXIF-MARKER' } })
    .jpeg({ quality: 90 })
    .toBuffer();
  const exifIn = (await sharp(jpegWithExif).metadata()).exif;
  const vJpeg = await validateImage(jpegWithExif).catch((e) => e);
  check('image: valid JPEG accepted', vJpeg instanceof Object && !(vJpeg instanceof Error), vJpeg instanceof Error ? vJpeg.message : '');
  if (!(vJpeg instanceof Error) && vJpeg) {
    check('image: JPEG dimensions recorded', vJpeg.width === 32 && vJpeg.height === 24, `${vJpeg.width}x${vJpeg.height}`);
    const outMeta = await sharp(vJpeg.data).metadata();
    check('image: EXIF stripped by normalisation', !exifIn || outMeta.exif === undefined, `exifIn=${!!exifIn} exifOut=${!!outMeta.exif}`);
    check('image: stored bytes are JPEG', outMeta.format === 'jpeg', String(outMeta.format));
  }
  const vPng = await validateImage(png).catch((e) => e);
  check('image: valid PNG accepted', vPng instanceof Object && !(vPng instanceof Error), vPng instanceof Error ? vPng.message : '');
  const vGif = await validateImage(gif).catch((e) => e);
  check('image: valid GIF accepted', vGif instanceof Object && !(vGif instanceof Error), vGif instanceof Error ? vGif.message : '');

  const truncated = jpeg.subarray(0, Math.floor(jpeg.length / 2));
  await expectMediaError('image: truncated JPEG rejected', () => validateImage(truncated), /corrupt|incomplete|not be read/i);
  const fakePng = Buffer.concat([png.subarray(0, 8), Buffer.alloc(64, 0x41)]);
  await expectMediaError('image: PNG magic + garbage rejected', () => validateImage(fakePng), /could not be read|corrupt/i);
  const bigSide = await makeSolidPng(12001, 4);
  await expectMediaError('image: over-wide image rejected (12001px)', () => validateImage(bigSide), /at most 12000 pixels/);
  const bombPng = patchPngIhdr(png, 8000, 5100); // 40.8 MP header, decode never attempted
  await expectMediaError('image: decompression bomb rejected by header (40.8MP)', () => validateImage(bombPng), /too many pixels/);

  const animGif = await validateImage(await makeAnimated('gif')).catch((e) => e);
  check('image: 3-frame animated GIF accepted', animGif instanceof Object && !(animGif instanceof Error), animGif instanceof Error ? animGif.message : '');
  if (!(animGif instanceof Error) && animGif) {
    const outMeta = await sharp(animGif.data, { animated: true }).metadata();
    check('image: GIF animation preserved frame-for-frame (3/3)', (outMeta.pages ?? 1) === 3, `pages=${outMeta.pages}`);
  }
  const animWebp = await validateImage(await makeAnimated('webp')).catch((e) => e);
  if (animWebp instanceof Error) {
    check('image: animated WebP round-trip preserved', false, animWebp.message);
  } else {
    const outMeta = await sharp(animWebp.data, { animated: true }).metadata();
    check('image: animated WebP round-trip preserved (3/3)', (outMeta.pages ?? 1) === 3, `pages=${outMeta.pages}`);
  }
  const manyFrames = await makeAnimated('gif', 201, 8);
  await expectMediaError('image: 201-frame GIF rejected (frame cap)', () => validateImage(manyFrames), /at most 200 frames/);

  // --- F4. animated round-trip probe (re-run every build) ---------------------
  try {
    const strip = await makeAnimated('gif', 3, 16);
    const inPages = (await sharp(strip, { animated: true }).metadata()).pages ?? 1;
    const re = await sharp(strip, { animated: true }).gif({ effort: 3 }).toBuffer();
    const outPages = (await sharp(re, { animated: true }).metadata()).pages ?? 1;
    check('F4: sharp animated GIF round-trip preserves frames', inPages === 3 && outPages === inPages, `${inPages}->${outPages}`);
  } catch (e) {
    check('F4: sharp animated GIF round-trip preserves frames', false, String(e));
  }

  // --- G. PDF policy ---------------------------------------------------------
  const vPdf = await validatePdf(pdf).catch((e) => e);
  check('pdf: valid PDF accepted', vPdf instanceof Object && !(vPdf instanceof Error), vPdf instanceof Error ? vPdf.message : '');
  if (!(vPdf instanceof Error) && vPdf) {
    check('pdf: stored byte-identical', vPdf.data.equals(pdf), `${vPdf.data.length} vs ${pdf.length}`);
    check('pdf: page count parsed', vPdf.pages === 1, String(vPdf.pages));
  }
  const smallPdf = Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), Buffer.alloc(400, 0x20), Buffer.from('%%EOF\n', 'latin1')]);
  await expectMediaError('pdf: undersized file rejected', () => validatePdf(smallPdf), /too small/);
  const noEof = buildPdf(PDF_OBJECTS, { withEof: false });
  await expectMediaError('pdf: missing %%EOF rejected (truncated)', () => validatePdf(noEof), /truncated|incomplete/);
  const active1 = buildPdf([
    '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>',
    PDF_OBJECTS[1],
    PDF_OBJECTS[2],
  ]);
  await expectMediaError('pdf: JavaScript/OpenAction rejected', () => validatePdf(active1), /active content/);
  const active2 = buildPdf(PDF_OBJECTS, { inject: '/EmbeddedFile' });
  await expectMediaError('pdf: embedded-file marker rejected', () => validatePdf(active2), /active content/);
  const enc = buildPdf(
    [...PDF_OBJECTS, '<< /Filter /Standard /V 1 /R 2 /O <' + '00'.repeat(32) + '> /U <' + '11'.repeat(32) + '> /P -4 >>'],
    { trailerExtra: ' /Encrypt 4 0 R' },
  );
  await expectMediaError('pdf: password-protected PDF rejected', () => validatePdf(enc), /Password-protected|malformed/);
  const notPdf = Buffer.concat([Buffer.alloc(1500, 0x41), Buffer.from('%PDF-1.4\n%%EOF\n')]);
  await expectMediaError('pdf: non-PDF with late header rejected', () => validatePdf(notPdf), /not a PDF/);

  // --- H. dispatch + caps drift guard ---------------------------------------
  const upImg = await validateUpload(jpeg).catch((e) => e);
  check('upload: image dispatches to image validation', upImg instanceof Object && !(upImg instanceof Error) && upImg.mime === 'image/jpeg', upImg instanceof Error ? upImg.message : String((upImg as { mime?: string })?.mime));
  const upPdf = await validateUpload(pdf).catch((e) => e);
  check('upload: PDF dispatches to PDF validation', upPdf instanceof Object && !(upPdf instanceof Error) && upPdf.mime === 'application/pdf', upPdf instanceof Error ? upPdf.message : String((upPdf as { mime?: string })?.mime));
  await expectMediaError('upload: unknown type rejected', () => validateUpload(Buffer.from('plain text, no magic bytes here')));

  const expectedCaps: [keyof typeof MEDIA_CAPS, number][] = [
    ['maxImageBytes', 5 * 1024 * 1024],
    ['maxDocumentBytes', 10 * 1024 * 1024],
    ['maxFilesPerApplication', 6],
    ['maxApplicationBytes', 40 * 1024 * 1024],
    ['maxAnimatedFrames', 200],
    ['maxAltLength', 200],
  ];
  for (const [k, v] of expectedCaps) check(`caps: ${k} matches the approved value`, MEDIA_CAPS[k] === v, `${MEDIA_CAPS[k]} !== ${v}`);

  // Hash sanity: the ticket hashing helper contract (SHA-256 hex) is used by routes.
  const ticketHash = createHash('sha256').update('ticket-value').digest('hex');
  check('ticket: sha256 produces 64 hex chars', /^[0-9a-f]{64}$/.test(ticketHash), ticketHash.slice(0, 12) + '…');

  // --- I. reconcile classifier (media:reconcile decision table) --------------
  const { classifyMedia, rowInvariants } = await import('../src/lib/reconcile');
  const now = new Date('2026-12-18T12:00:00Z');
  const baseRow = {
    id: 'row1', bucket: 'media', path: 'media/a.png', url: 'https://x/media/a.png', status: 'ACTIVE' as const,
    statusReason: null, shopId: 's1', shopApplicationId: null, uploadedBy: 'u1', role: null,
    promotedFromId: null, deletedAt: null,
  };
  const healthy = classifyMedia({
    rows: [baseRow],
    mediaObjects: [{ path: 'media/a.png', createdAt: now }],
    documentObjects: [],
    reservations: [{ id: 'r1', bytes: 10, expiresAt: new Date(now.getTime() + 60_000) }],
    now,
    orphanGraceMs: 3_600_000,
  });
  check('reconcile: clean state yields no findings', healthy.length === 0, JSON.stringify(healthy));

  const missing = classifyMedia({
    rows: [baseRow], mediaObjects: [], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: ACTIVE row with no object => row-missing-object (fix=mark-row-deleted)',
    missing.length === 1 && missing[0].kind === 'row-missing-object' && missing[0].fix === 'mark-row-deleted', JSON.stringify(missing));

  const stale = classifyMedia({
    rows: [{ ...baseRow, status: 'DELETED' as const, deletedAt: now }],
    mediaObjects: [{ path: 'media/a.png', createdAt: now }],
    documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: DELETED row with object => stale-object (fix=delete-object)',
    stale.length === 1 && stale[0].kind === 'stale-object' && stale[0].fix === 'delete-object', JSON.stringify(stale));

  const orphanOld = classifyMedia({
    rows: [], mediaObjects: [{ path: 'media/orphan.png', createdAt: new Date(now.getTime() - 7_200_000) }],
    documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: old object with no row => orphan-object (fix=delete-object)',
    orphanOld.length === 1 && orphanOld[0].kind === 'orphan-object' && orphanOld[0].fix === 'delete-object', JSON.stringify(orphanOld));

  const orphanFresh = classifyMedia({
    rows: [], mediaObjects: [{ path: 'media/fresh.png', createdAt: new Date(now.getTime() - 60_000) }],
    documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: fresh object (in-flight) is NOT an orphan', orphanFresh.length === 0, JSON.stringify(orphanFresh));

  const expired = classifyMedia({
    rows: [], mediaObjects: [], documentObjects: [],
    reservations: [{ id: 'r2', bytes: 5, expiresAt: new Date(now.getTime() - 1000) }],
    now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: expired reservation flagged (fix=delete-reservation)',
    expired.length === 1 && expired[0].kind === 'expired-reservation' && expired[0].fix === 'delete-reservation', JSON.stringify(expired));

  const docRow = {
    id: 'row2', bucket: 'documents', path: 'documents/app1/document-x.pdf', url: null, status: 'ACTIVE' as const,
    statusReason: null, shopId: null, shopApplicationId: 'app1', uploadedBy: null, role: 'document',
    promotedFromId: null, deletedAt: null,
  };
  check('reconcile: valid document row passes the matrix', rowInvariants(docRow).length === 0, JSON.stringify(rowInvariants(docRow)));
  check('reconcile: document with URL violates the matrix', rowInvariants({ ...docRow, url: 'https://x/leak' }).length === 1);
  check('reconcile: media row without uploader/promotion violates the matrix',
    rowInvariants({ ...baseRow, uploadedBy: null }).length === 1);
  check('reconcile: DELETED row without deletedAt violates the matrix',
    rowInvariants({ ...baseRow, status: 'DELETED' as const, statusReason: 'x' }).some((r) => /deletedAt/.test(r)));
  const inv = classifyMedia({
    rows: [{ ...baseRow, url: null }], mediaObjects: [{ path: 'media/a.png', createdAt: now }],
    documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: invariant violations are report-only (fix=none)',
    inv.length === 1 && inv[0].kind === 'invariant-violation' && inv[0].fix === 'none', JSON.stringify(inv));

  // PENDING_DELETE (the delete route's queued state): a crash mid-delete must be
  // finished by reconcile, a fresh mark must NOT be touched (in-flight delete).
  const pdNoObj = classifyMedia({
    rows: [{ ...baseRow, status: 'PENDING_DELETE' as const, deletedAt: now }],
    mediaObjects: [], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: PENDING_DELETE with no object => row-missing-object (completes the deletion)',
    pdNoObj.length === 1 && pdNoObj[0].kind === 'row-missing-object' && pdNoObj[0].fix === 'mark-row-deleted', JSON.stringify(pdNoObj));

  const pdFresh = classifyMedia({
    rows: [{ ...baseRow, status: 'PENDING_DELETE' as const, deletedAt: new Date(now.getTime() - 60_000) }],
    mediaObjects: [{ path: 'media/a.png', createdAt: now }], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: fresh PENDING_DELETE mark with object is left alone (in-flight)', pdFresh.length === 0, JSON.stringify(pdFresh));

  const pdStale = classifyMedia({
    rows: [{ ...baseRow, status: 'PENDING_DELETE' as const, deletedAt: new Date(now.getTime() - 7_200_000) }],
    mediaObjects: [{ path: 'media/a.png', createdAt: now }], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: stale PENDING_DELETE mark with object => stale-object (fix=delete-object)',
    pdStale.length === 1 && pdStale[0].kind === 'stale-object' && pdStale[0].fix === 'delete-object', JSON.stringify(pdStale));

  const pdNoMark = classifyMedia({
    rows: [{ ...baseRow, status: 'PENDING_DELETE' as const }],
    mediaObjects: [{ path: 'media/a.png', createdAt: now }], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: PENDING_DELETE without deletedAt violates the matrix',
    pdNoMark.some((f) => f.kind === 'invariant-violation' && /deletedAt/.test(f.detail)), JSON.stringify(pdNoMark));

  // A DELETED tombstone whose owner account was purged (FK SetNull — fixture
  // cleanup; no production purge path) must not be an ownership violation.
  const tomb = classifyMedia({
    rows: [{ ...baseRow, status: 'DELETED' as const, deletedAt: now, uploadedBy: null, shopId: null }],
    mediaObjects: [], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: DELETED tombstone with purged owner is clean (ownership is live-rows-only)',
    tomb.length === 0, JSON.stringify(tomb));

  const tombNoDeletedAt = classifyMedia({
    rows: [{ ...baseRow, status: 'DELETED' as const, uploadedBy: null, shopId: null }],
    mediaObjects: [], documentObjects: [], reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: DELETED tombstone still must carry deletedAt (lifecycle check kept)',
    tombNoDeletedAt.some((f) => f.kind === 'invariant-violation' && /deletedAt/.test(f.detail)), JSON.stringify(tombNoDeletedAt));

  // Document objects are tracked in the documents namespace only.
  const crossBucket = classifyMedia({
    rows: [{ ...docRow, status: 'DELETED' as const, deletedAt: now }],
    mediaObjects: [], documentObjects: [{ path: 'documents/app1/document-x.pdf', createdAt: now }],
    reservations: [], now, orphanGraceMs: 3_600_000,
  });
  check('reconcile: documents namespace checked independently of media',
    crossBucket.length === 1 && crossBucket[0].kind === 'stale-object', JSON.stringify(crossBucket));

  // Touch deflateSync import so the helper stays available for future fixtures.
  check('fixtures: zlib available for future payloads', typeof deflateSync === 'function');

  console.log(JSON.stringify(results));
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
