/**
 * Minimal multipart/form-data reader with a HARD byte cap.
 *
 * The body is read from the request stream and aborted the moment it exceeds
 * `maxBytes` (the reader is cancelled, so an oversized upload never buffers
 * unbounded data), then parsed with a dependency-free multipart parser.
 * Only the parts this app accepts are handled: text fields and file parts.
 */

export class RequestTooLargeError extends Error {
  constructor() {
    super('Request body exceeds the size limit.');
    this.name = 'RequestTooLargeError';
  }
}

export class MultipartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MultipartError';
  }
}

export type MultipartFile = { field: string; filename: string; contentType: string; data: Buffer };
export type ParsedMultipart = { fields: Record<string, string>; files: MultipartFile[] };

/** Reads the request body, aborting as soon as it exceeds maxBytes (413 path). */
export async function readBodyCapped(req: Request, maxBytes: number): Promise<Buffer> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) throw new RequestTooLargeError();
  if (!req.body) throw new MultipartError('Empty request body.');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new RequestTooLargeError();
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)),
    total,
  );
}

const headerValue = (headers: string, name: string): string | null => {
  const m = new RegExp(`(^|\\r\\n)${name}:\\s*([^\\r\\n]*)`, 'i').exec(headers);
  return m ? m[2].trim() : null;
};

/**
 * Parses a buffered multipart body. Fields come back as strings (UTF-8), files as
 * raw buffers with their declared name and content type (never trusted for validation).
 */
export function parseMultipart(body: Buffer, contentType: string | null): ParsedMultipart {
  if (!contentType || !/multipart\/form-data/i.test(contentType)) {
    throw new MultipartError('Expected a multipart/form-data request.');
  }
  const bm = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (bm?.[1] ?? bm?.[2] ?? '').trim();
  if (!boundary) throw new MultipartError('Missing multipart boundary.');
  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const crlf = Buffer.from('\r\n', 'latin1');
  const fields: Record<string, string> = {};
  const files: MultipartFile[] = [];

  let pos = body.indexOf(delim);
  if (pos < 0) throw new MultipartError('Malformed multipart body.');
  for (;;) {
    let start = pos + delim.length;
    const marker = body.subarray(start, start + 2).toString('latin1');
    if (marker === '--') break; // closing delimiter
    if (marker !== '\r\n') throw new MultipartError('Malformed multipart delimiter.');
    start += 2;
    const headerEnd = body.indexOf('\r\n\r\n', start);
    if (headerEnd < 0) throw new MultipartError('Malformed part headers.');
    const headers = body.subarray(start, headerEnd).toString('latin1');
    const dataStart = headerEnd + 4;
    const next = body.indexOf(delim, dataStart);
    if (next < 0) throw new MultipartError('Unterminated multipart part.');
    // The CRLF immediately before the next delimiter belongs to the framing, not the data.
    const dataEnd = body.subarray(next - 2, next).equals(crlf) ? next - 2 : next;
    const data = body.subarray(dataStart, dataEnd);

    const disposition = headerValue(headers, 'content-disposition') ?? '';
    const nameM = /name="([^"]*)"/i.exec(disposition);
    const fileM = /filename="([^"]*)"/i.exec(disposition);
    const name = nameM ? nameM[1] : '';
    if (name) {
      if (fileM) {
        files.push({
          field: name,
          filename: fileM[1],
          contentType: (headerValue(headers, 'content-type') ?? '').split(';')[0].trim(),
          data: Buffer.from(data),
        });
      } else {
        fields[name] = data.toString('utf8');
      }
    }
    pos = next;
  }
  return { fields, files };
}
