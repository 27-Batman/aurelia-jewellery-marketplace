/**
 * Supabase Storage REST client — server-side only.
 *
 * The service-role key NEVER leaves this process: it is read from the environment at
 * call time, never inlined, never prefixed with NEXT_PUBLIC_, never logged. The browser
 * only ever sees public object URLs (bucket="aurelia-media") or streams that our own
 * authenticated routes proxy (bucket="aurelia-documents").
 *
 * SUPABASE_STORAGE_URL is the project ORIGIN only (e.g. https://<ref>.supabase.co);
 * every endpoint is constructed from it here and nowhere else:
 *   upload  POST   {origin}/storage/v1/object/{bucket}/{path}
 *   get     GET    {origin}/storage/v1/object/{bucket}/{path}
 *   head    HEAD   {origin}/storage/v1/object/{bucket}/{path}
 *   delete  DELETE {origin}/storage/v1/object/{bucket}/{path}
 *   list    POST   {origin}/storage/v1/object/list/{bucket}
 *   public  {origin}/storage/v1/object/public/{bucket}/{path}
 */

export type StorageConfig = {
  origin: string;
  serviceKey: string;
  mediaBucket: string;
  docsBucket: string;
};

/** Thrown when storage is not configured correctly; callers answer 503 without details. */
export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageConfigError';
  }
}

/** Thrown for storage API failures; status is the upstream status (0 = network). */
export class StorageError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'StorageError';
  }
}

const DEFAULT_MEDIA_BUCKET = 'aurelia-media';
const DEFAULT_DOCS_BUCKET = 'aurelia-documents';
/** Local Supabase (supabase start) speaks plain http; everything else must be https. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Validates the storage environment. Pure (takes the env object) so unit checks can
 * exercise it with synthetic values without touching the real environment.
 *
 * Rules: origin must be an absolute URL with no path/query/hash (trailing slash
 * tolerated), scheme https (http only for local hosts), non-empty service key.
 */
export function resolveStorageConfig(
  env: Record<string, string | undefined>,
  opts: { requireKey?: boolean } = {},
): StorageConfig {
  const requireKey = opts.requireKey !== false;
  // SUPABASE_URL is the common Supabase convention; SUPABASE_STORAGE_URL is the
  // explicit Phase 2 name and wins when both are present.
  const raw = (env.SUPABASE_STORAGE_URL ?? env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw) throw new StorageConfigError('SUPABASE_STORAGE_URL is not set.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new StorageConfigError('SUPABASE_STORAGE_URL is not a valid URL.');
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new StorageConfigError('SUPABASE_STORAGE_URL must use https (http is allowed only for localhost).');
  }
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) {
    throw new StorageConfigError('SUPABASE_STORAGE_URL must be an origin only, without path, query or fragment.');
  }
  const origin = `${url.protocol}//${url.host}`;
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (requireKey && !serviceKey) throw new StorageConfigError('SUPABASE_SERVICE_ROLE_KEY is not set.');
  return {
    origin,
    serviceKey,
    mediaBucket: (env.SUPABASE_STORAGE_BUCKET ?? '').trim() || DEFAULT_MEDIA_BUCKET,
    docsBucket: (env.SUPABASE_STORAGE_DOCS_BUCKET ?? '').trim() || DEFAULT_DOCS_BUCKET,
  };
}

/** Runtime wrapper over process.env; throws StorageConfigError when unset/invalid. */
export function getStorageConfig(): StorageConfig {
  return resolveStorageConfig(process.env as Record<string, string | undefined>);
}

/** URL-encodes every path segment (the key is server-generated, this is defence in depth). */
function encPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

const api = (cfg: StorageConfig) => `${cfg.origin}/storage/v1`;

/** Object endpoint for upload/get/head/delete. */
export function objectUrl(cfg: StorageConfig, bucket: string, path: string): string {
  return `${api(cfg)}/object/${encodeURIComponent(bucket)}/${encPath(path)}`;
}

/** Public read endpoint (only for the public media bucket). */
export function publicObjectUrl(cfg: StorageConfig, bucket: string, path: string): string {
  return `${api(cfg)}/object/public/${encodeURIComponent(bucket)}/${encPath(path)}`;
}

export function listUrl(cfg: StorageConfig, bucket: string): string {
  return `${api(cfg)}/object/list/${encodeURIComponent(bucket)}`;
}

/** Bucket administration endpoint (setup script only — never called during requests). */
export function bucketAdminUrl(cfg: StorageConfig): string {
  return `${api(cfg)}/bucket`;
}

function headers(cfg: StorageConfig, mime?: string): Record<string, string> {
  const h: Record<string, string> = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` };
  if (mime) h['Content-Type'] = mime;
  return h;
}

/**
 * Maps a MediaAsset.bucket ownership value ('media' | 'documents') to the real
 * Supabase bucket id. The DB column is an ownership tag, NOT the bucket id —
 * storage calls must go through this helper.
 */
export function bucketId(cfg: StorageConfig, bucket: string): string {
  return bucket === 'documents' ? cfg.docsBucket : cfg.mediaBucket;
}

async function resMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text) as { message?: string; error?: string };
    return j.message || j.error || text.slice(0, 200);
  } catch {
    return text.slice(0, 200);
  }
}

/** Uploads bytes to a private/internal path. Overwrites are forbidden (x-upsert: false). */
export async function putStorageObject(cfg: StorageConfig, bucket: string, path: string, body: Uint8Array, mime: string): Promise<void> {
  const res = await fetch(objectUrl(cfg, bucket, path), {
    method: 'POST',
    headers: { ...headers(cfg, mime), 'x-upsert': 'false' },
    body: body as unknown as BodyInit,
  });
  if (!res.ok) throw new StorageError(`storage upload failed: ${await resMessage(res)}`, res.status);
}

/** Downloads an object's bytes (server-side, e.g. the admin document proxy). */
export async function getStorageObject(cfg: StorageConfig, bucket: string, path: string): Promise<Uint8Array> {
  const res = await fetch(objectUrl(cfg, bucket, path), { headers: headers(cfg), cache: 'no-store' });
  if (!res.ok) {
    const msg = await resMessage(res);
    // Normalise Supabase's 400 "Object not found" to a 404 so callers can key off it.
    const status = res.status === 400 && /object not found/i.test(msg) ? 404 : res.status;
    throw new StorageError(`storage download failed: ${msg}`, status);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/** True when the object exists (ranged GET — Supabase Storage does not serve HEAD). */
export async function headStorageObject(cfg: StorageConfig, bucket: string, path: string): Promise<boolean> {
  const res = await fetch(objectUrl(cfg, bucket, path), { headers: { ...headers(cfg), Range: 'bytes=0-0' } });
  if (res.ok || res.status === 206) {
    await res.body?.cancel().catch(() => {});
    return true;
  }
  const msg = await resMessage(res);
  if (res.status === 404 || (res.status === 400 && /object not found/i.test(msg))) return false;
  throw new StorageError(`storage head failed: ${msg}`, res.status);
}

/**
 * Deletes an object. A 404 counts as success so retries stay idempotent
 * (reconciliation rule: deleting an already-gone object is done, not an error).
 */
export async function deleteStorageObject(cfg: StorageConfig, bucket: string, path: string): Promise<void> {
  const res = await fetch(objectUrl(cfg, bucket, path), { method: 'DELETE', headers: headers(cfg) });
  if (res.ok || res.status === 404) return;
  const msg = await resMessage(res);
  // Supabase reports deleting a missing object as 400 "Object not found".
  if (res.status === 400 && /object not found/i.test(msg)) return;
  throw new StorageError(`storage delete failed: ${msg}`, res.status);
}

/**
 * Lists object paths under a directory prefix (e.g. "media/").
 *
 * Supabase Storage semantics discovered by probing: the prefix only matches at
 * directory boundaries ("media/x" matches nothing — it must be "media/"), names
 * come back RELATIVE to the prefix, sub-directory markers have id = null, and
 * listing is NOT recursive (only direct children). This wrapper normalises the
 * prefix and returns full bucket-relative file paths.
 */
export async function listStorageObjects(cfg: StorageConfig, bucket: string, prefix: string): Promise<string[]> {
  const norm = prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix;
  const names: string[] = [];
  let offset = 0;
  for (;;) {
    const res = await fetch(listUrl(cfg, bucket), {
      method: 'POST',
      headers: headers(cfg, 'application/json'),
      body: JSON.stringify({ prefix: norm, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) throw new StorageError(`storage list failed: ${await resMessage(res)}`, res.status);
    const page = (await res.json()) as { name?: string; id?: string | null }[] | null;
    const rows = Array.isArray(page) ? page : [];
    for (const r of rows) if (typeof r.name === 'string' && typeof r.id === 'string') names.push(norm + r.name);
    if (rows.length < 1000) break;
    offset += rows.length;
  }
  return names;
}

/** Raw direct-children entries (id === null marks a sub-directory). */
async function listEntries(cfg: StorageConfig, bucket: string, prefix: string): Promise<{ name: string; id: string | null; createdAt: Date | null }[]> {
  const out: { name: string; id: string | null; createdAt: Date | null }[] = [];
  let offset = 0;
  for (;;) {
    const res = await fetch(listUrl(cfg, bucket), {
      method: 'POST',
      headers: headers(cfg, 'application/json'),
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) throw new StorageError(`storage list failed: ${await resMessage(res)}`, res.status);
    const page = (await res.json()) as { name?: string; id?: string | null; created_at?: string | null }[] | null;
    const rows = (Array.isArray(page) ? page : []).filter((r) => typeof r.name === 'string');
    out.push(
      ...rows.map((r) => ({
        name: r.name as string,
        id: r.id ?? null,
        createdAt: r.created_at ? new Date(r.created_at) : null,
      })),
    );
    if (rows.length < 1000) break;
    offset += rows.length;
  }
  return out;
}

export type StorageObjectInfo = { path: string; createdAt: Date | null };

/**
 * Recursively lists every file under a prefix (walks id === null directory
 * markers) with its storage-side creation time. Reconciliation uses the age to
 * avoid touching objects an in-flight upload has not yet given a row.
 */
export async function listStorageObjectDetails(cfg: StorageConfig, bucket: string, prefix = ''): Promise<StorageObjectInfo[]> {
  const start = prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix;
  const out: StorageObjectInfo[] = [];
  const walk = async (dir: string) => {
    const entries = await listEntries(cfg, bucket, dir);
    for (const e of entries) {
      if (e.id === null) await walk(`${dir}${e.name}/`);
      else out.push({ path: `${dir}${e.name}`, createdAt: e.createdAt });
    }
  };
  await walk(start);
  return out;
}

/** Recursively lists every file path under a prefix (reconcile + cleanup helper). */
export async function listStorageObjectsRecursive(cfg: StorageConfig, bucket: string, prefix = ''): Promise<string[]> {
  return (await listStorageObjectDetails(cfg, bucket, prefix)).map((o) => o.path);
}

/** Buckets as reported by the storage admin API (setup script only). */
export async function listBuckets(cfg: StorageConfig): Promise<{ id: string; public: boolean }[]> {
  const res = await fetch(bucketAdminUrl(cfg), { headers: headers(cfg) });
  if (!res.ok) throw new StorageError(`bucket list failed: ${await resMessage(res)}`, res.status);
  const rows = (await res.json()) as { id: string; public: boolean }[];
  return Array.isArray(rows) ? rows : [];
}

/** Creates a bucket (setup script only). 409 = already exists, treated as success by callers. */
export async function createBucket(
  cfg: StorageConfig,
  def: { id: string; name: string; public: boolean; fileSizeLimit: number; allowedMimeTypes: string[] },
): Promise<void> {
  const res = await fetch(bucketAdminUrl(cfg), {
    method: 'POST',
    headers: headers(cfg, 'application/json'),
    body: JSON.stringify(def),
  });
  if (res.ok || res.status === 409) return;
  throw new StorageError(`bucket create failed: ${await resMessage(res)}`, res.status);
}
