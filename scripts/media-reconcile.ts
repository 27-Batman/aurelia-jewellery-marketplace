/* Phase 2 media reconciliation — report-only by default; `--fix` applies only
 * the mechanically safe corrections classifyMedia marks as fixable:
 *   row-missing-object   -> mark the row DELETED (statusReason: object-missing)
 *   stale-object         -> delete the object of an already-DELETED row
 *   orphan-object        -> delete storage objects with no row (older than the
 *                           grace period only, so in-flight uploads are safe)
 *   expired-reservation  -> delete UploadReservation rows past their TTL
 *   invariant-violation  -> report only (never auto-fixed; needs a human)
 *
 * `--fix` runs to a FIXPOINT (bounded rounds): finishing a stuck deletion is
 * two mechanical steps — delete the leftover object, then mark the row DELETED —
 * and a single pass would leave the second step for the operator to discover on
 * the next run. Invariant violations carry fix 'none', so the loop stops as soon
 * as only human decisions remain.
 *
 * Reads the service-role key from the environment; never prints secrets.
 *
 * Run: npx tsx scripts/media-reconcile.ts [--fix]
 *      (or: npm run media:reconcile [-- --fix]) */
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

import { PrismaClient } from '@prisma/client';
import {
  deleteStorageObject,
  bucketId,
  getStorageConfig,
  listStorageObjectDetails,
  StorageConfigError,
} from '../src/lib/storage';
import { classifyMedia, type Finding, type ReconcileRow } from '../src/lib/reconcile';

const FIX = process.argv.includes('--fix');
// Grace period before an unreferenced object is considered an orphan. Overridable
// for testing/ops (e.g. RECONCILE_ORPHAN_GRACE_MS=0 to see everything at once).
const ORPHAN_GRACE_MS = Number(process.env.RECONCILE_ORPHAN_GRACE_MS ?? 60 * 60_000);
/** Bound on fixpoint rounds (each mechanically-safe finding is re-checked after every round). */
const MAX_FIX_ROUNDS = 5;

const db = new PrismaClient();

type Snapshot = {
  rows: ReconcileRow[];
  reservations: { id: string; bytes: number; expiresAt: Date }[];
  mediaObjects: { path: string; createdAt: Date | null }[];
  documentObjects: { path: string; createdAt: Date | null }[];
};

/** Fresh gather + classify — used for the initial report and after every fix round. */
async function classifyNow(): Promise<{ snap: Snapshot; findings: Finding[] }> {
  const [rows, reservations, mediaObjects, documentObjects] = await Promise.all([
    db.mediaAsset.findMany({
      select: {
        id: true, bucket: true, path: true, url: true, status: true, statusReason: true,
        shopId: true, shopApplicationId: true, uploadedBy: true, role: true,
        promotedFromId: true, deletedAt: true,
      },
    }),
    db.uploadReservation.findMany({ select: { id: true, bytes: true, expiresAt: true } }),
    listStorageObjectDetails(cfg, cfg.mediaBucket, 'media/'),
    listStorageObjectDetails(cfg, cfg.docsBucket, 'documents/'),
  ]);
  const snap: Snapshot = { rows: rows as ReconcileRow[], reservations, mediaObjects, documentObjects };
  return {
    snap,
    findings: classifyMedia({
      rows: snap.rows,
      mediaObjects,
      documentObjects,
      reservations,
      now: new Date(),
      orphanGraceMs: ORPHAN_GRACE_MS,
    }),
  };
}

let cfg: ReturnType<typeof getStorageConfig>;

async function main() {
  try {
    cfg = getStorageConfig();
  } catch (e) {
    if (e instanceof StorageConfigError) {
      console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
      process.exitCode = 1;
      return;
    }
    throw e;
  }

  const initial = await classifyNow();
  const findings = initial.findings;

  const applied: string[] = [];
  const failed: string[] = [];
  let post = findings;
  if (FIX) {
    for (let round = 0; round < MAX_FIX_ROUNDS; round++) {
      const fixable = post.filter((f) => f.fix !== 'none');
      if (!fixable.length) break;
      for (const f of fixable) {
        try {
          if (f.fix === 'mark-row-deleted' && f.rowId) {
            await db.mediaAsset.update({
              where: { id: f.rowId },
              data: { status: 'DELETED', statusReason: 'object-missing', deletedAt: new Date() },
            });
            applied.push(`marked row ${f.rowId} DELETED (object missing)`);
          } else if (f.fix === 'delete-object' && f.objectPath) {
            const row = f.rowId
              ? initial.snap.rows.find((r) => r.id === f.rowId)
              : initial.snap.rows.find((r) => r.path === f.objectPath && r.status === 'DELETED');
            const bucketTag = f.rowId ? row?.bucket : f.objectPath.startsWith('documents/') ? 'documents' : 'media';
            if (bucketTag !== 'media' && bucketTag !== 'documents') throw new Error('cannot resolve bucket');
            await deleteStorageObject(cfg, bucketId(cfg, bucketTag), f.objectPath);
            applied.push(`deleted object "${f.objectPath}"`);
          } else if (f.fix === 'delete-reservation' && f.reservationId) {
            await db.uploadReservation.delete({ where: { id: f.reservationId } });
            applied.push(`deleted expired reservation ${f.reservationId}`);
          }
        } catch (e) {
          failed.push(`${f.kind}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      // Re-classify on FRESH state (re-fetched rows + objects) so the next round
      // (and the final report) reflects reality, not the pre-fix snapshot.
      post = (await classifyNow()).findings;
    }
  }

  const byKind = (list: Finding[]) =>
    list.reduce<Record<string, number>>((acc, f) => ((acc[f.kind] = (acc[f.kind] ?? 0) + 1), acc), {});

  console.log(
    JSON.stringify(
      {
        mode: FIX ? 'fix' : 'report',
        counts: {
          rows: initial.snap.rows.length,
          mediaObjects: initial.snap.mediaObjects.length,
          documentObjects: initial.snap.documentObjects.length,
          reservations: initial.snap.reservations.length,
        },
        findings: findings.length,
        findingsByKind: byKind(findings),
        details: findings.map((f) => ({ kind: f.kind, detail: f.detail })),
        ...(FIX ? { applied, failed, remaining: post.length, remainingByKind: byKind(post) } : {}),
        ok: FIX ? failed.length === 0 && post.filter((f) => f.fix !== 'none').length === 0 : true,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
