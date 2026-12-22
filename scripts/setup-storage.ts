/* Phase 2 storage bootstrap — explicit, idempotent, NEVER called during requests.
 *
 * Creates or verifies the two Supabase Storage buckets. Report-only by default;
 * `--fix` performs the repairs (create missing bucket, correct bucket settings).
 * The service-role key is read from the environment and never printed.
 *
 * Run: npx tsx scripts/setup-storage.ts [--fix] */
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

import { createBucket, listBuckets, resolveStorageConfig, StorageConfigError, type StorageConfig } from '../src/lib/storage';
import { DOCUMENT_MIMES, IMAGE_MIMES, MEDIA_CAPS } from '../src/lib/media';

type Desired = { id: string; name: string; public: boolean; fileSizeLimit: number; allowedMimeTypes: readonly string[] };
const DESIRED: Desired[] = [
  {
    id: 'aurelia-media',
    name: 'Aurelia public media',
    public: true,
    fileSizeLimit: MEDIA_CAPS.maxImageBytes,
    allowedMimeTypes: IMAGE_MIMES,
  },
  {
    id: 'aurelia-documents',
    name: 'Aurelia private documents',
    public: false,
    fileSizeLimit: MEDIA_CAPS.maxDocumentBytes,
    allowedMimeTypes: DOCUMENT_MIMES,
  },
];

type Action = { bucket: string; action: string; ok: boolean; detail: string };

/** Attempts to correct an existing bucket's settings (only used with --fix). */
async function patchBucket(cfg: StorageConfig, id: string, fields: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${cfg.origin}/storage/v1/bucket/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`bucket patch failed (${res.status}): ${text.slice(0, 200)}`);
  }
}

async function main() {
  const fix = process.argv.includes('--fix');
  const actions: Action[] = [];
  let cfg: StorageConfig;
  try {
    cfg = resolveStorageConfig(process.env as Record<string, string | undefined>);
  } catch (e) {
    const msg = e instanceof StorageConfigError ? e.message : String(e);
    console.log(JSON.stringify({ ok: false, fix, actions: [], configError: msg }));
    process.exit(1);
    return;
  }

  const existing = new Map((await listBuckets(cfg)).map((b) => [b.id, b]));
  let remaining = 0;

  for (const want of DESIRED) {
    const have = existing.get(want.id);
    if (!have) {
      if (!fix) {
        actions.push({ bucket: want.id, action: 'create', ok: false, detail: 'bucket missing (run with --fix)' });
        remaining++;
        continue;
      }
      try {
        await createBucket(cfg, {
          id: want.id,
          name: want.name,
          public: want.public,
          fileSizeLimit: want.fileSizeLimit,
          allowedMimeTypes: [...want.allowedMimeTypes],
        });
        actions.push({ bucket: want.id, action: 'create', ok: true, detail: 'created' });
      } catch (e) {
        actions.push({ bucket: want.id, action: 'create', ok: false, detail: String(e instanceof Error ? e.message : e) });
        remaining++;
      }
      continue;
    }
    if (have.public !== want.public) {
      if (!fix) {
        actions.push({ bucket: want.id, action: 'verify', ok: false, detail: `public=${have.public}, expected ${want.public} (run with --fix)` });
        remaining++;
        continue;
      }
      try {
        await patchBucket(cfg, want.id, { public: want.public });
        actions.push({ bucket: want.id, action: 'verify', ok: true, detail: `public flag corrected to ${want.public}` });
      } catch (e) {
        actions.push({ bucket: want.id, action: 'verify', ok: false, detail: String(e instanceof Error ? e.message : e) });
        remaining++;
        continue;
      }
    } else {
      actions.push({ bucket: want.id, action: 'verify', ok: true, detail: `exists, public=${want.public}` });
    }
  }

  const ok = remaining === 0;
  console.log(JSON.stringify({ ok, fix, actions }, null, 2));
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
