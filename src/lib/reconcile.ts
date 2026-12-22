/**
 * Pure classification logic for `media:reconcile` (Revision 3: report-only by
 * default; `--fix` applies only the mechanically safe corrections this module
 * marks as fixable).
 *
 * Inputs are plain snapshots — no I/O here — so the decision table is unit
 * testable in checks-phase2. The script (scripts/media-reconcile.ts) gathers
 * rows/objects/reservations, calls `classify`, prints the report, and (with
 * --fix) applies the `fix` action of each finding.
 */

export type ReconcileRow = {
  id: string;
  bucket: string; // "media" | "documents" (ownership tag, NOT the storage bucket id)
  path: string;
  url: string | null;
  status: 'ACTIVE' | 'PENDING_DELETE' | 'DELETED';
  statusReason: string | null;
  shopId: string | null;
  shopApplicationId: string | null;
  uploadedBy: string | null;
  role: string | null;
  promotedFromId: string | null;
  deletedAt: Date | null;
};

export type ReconcileObject = { path: string; createdAt: Date | null };

export type ReconcileReservation = { id: string; bytes: number; expiresAt: Date };

export type FixAction = 'mark-row-deleted' | 'delete-object' | 'delete-reservation' | 'none';

export type Finding = {
  kind:
    | 'row-missing-object' // ACTIVE row whose object is gone from storage
    | 'stale-object' // DELETED row whose object was never removed
    | 'orphan-object' // storage object with no row at all
    | 'expired-reservation' // reservation past its TTL
    | 'invariant-violation'; // ownership/lifecycle matrix breach
  detail: string;
  fix: FixAction;
  rowId?: string;
  objectPath?: string;
  reservationId?: string;
};

export type ClassifyInput = {
  rows: ReconcileRow[];
  mediaObjects: ReconcileObject[];
  documentObjects: ReconcileObject[];
  reservations: ReconcileReservation[];
  now: Date;
  /** Objects younger than this are never treated as orphans (in-flight uploads). */
  orphanGraceMs: number;
};

/** Ownership + lifecycle matrix (approved Revision 3). Returns violation reasons.
 *  Ownership is only enforceable while the row is in the library: purging a
 *  Shop/User sets the FK columns to NULL (onDelete: SetNull — no production
 *  purge path exists, test fixture cleanup does), so a DELETED tombstone may
 *  legitimately have lost its owner. Tombstones keep lifecycle + structural
 *  checks; live rows (ACTIVE, PENDING_DELETE) must satisfy the full matrix. */
export function rowInvariants(r: ReconcileRow): string[] {
  const v: string[] = [];
  const live = r.status !== 'DELETED';
  if (r.bucket === 'documents') {
    if (live && !r.shopApplicationId) v.push('document row is not application-owned');
    if (r.uploadedBy) v.push('document row has an uploader');
    if (r.url) v.push('document row exposes a URL');
    if (!r.role) v.push('document row has no role');
  } else if (r.bucket === 'media') {
    if (r.shopApplicationId) v.push('media row is application-owned');
    if (r.url === null) v.push('media row has no URL');
    if (r.role) v.push('media row carries a document role');
    // uploadedBy IS NULL <=> shopApplicationId IS NOT NULL (global biconditional):
    // a live media row must be accountable to an uploader or a promotion source.
    if (live && r.uploadedBy === null && r.promotedFromId === null) v.push('media row has no uploader and no promotion source');
  } else {
    v.push(`unknown bucket tag "${r.bucket}"`);
  }
  if (r.status === 'DELETED' && !r.deletedAt) v.push('DELETED row has no deletedAt');
  if (r.status === 'PENDING_DELETE' && !r.deletedAt) v.push('PENDING_DELETE row has no deletedAt');
  if (r.status === 'ACTIVE' && r.deletedAt) v.push('ACTIVE row has deletedAt set');
  return v;
}

export function classifyMedia(input: ClassifyInput): Finding[] {
  const findings: Finding[] = [];
  const graceCutoff = new Date(input.now.getTime() - input.orphanGraceMs);

  // Rows vs objects (each row is checked against ITS bucket's object namespace).
  const objectsByBucket: Record<string, Map<string, ReconcileObject>> = {
    media: new Map(input.mediaObjects.map((o) => [o.path, o])),
    documents: new Map(input.documentObjects.map((o) => [o.path, o])),
  };
  const rowPaths = new Set<string>();
  for (const r of input.rows) {
    const key = `${r.bucket}:${r.path}`;
    rowPaths.add(key);
    const obj = objectsByBucket[r.bucket]?.get(r.path);
    // ACTIVE: object must exist. PENDING_DELETE with no object: the deletion
    // half-completed (crash between row mark and object removal) — finishing it
    // is mechanically safe, so the same fix applies.
    if ((r.status === 'ACTIVE' || r.status === 'PENDING_DELETE') && !obj) {
      findings.push({
        kind: 'row-missing-object',
        detail: `${r.status} ${r.bucket} row ${r.id} points at missing object "${r.path}"`,
        fix: 'mark-row-deleted',
        rowId: r.id,
        objectPath: r.path,
      });
    }
    if (r.status === 'DELETED' && obj) {
      findings.push({
        kind: 'stale-object',
        detail: `DELETED row ${r.id} still has object "${r.path}" in ${r.bucket}`,
        fix: 'delete-object',
        rowId: r.id,
        objectPath: r.path,
      });
    }
    // PENDING_DELETE with the object still present is only stale once the mark
    // is older than the grace period (a fresh mark may be an in-flight delete).
    if (r.status === 'PENDING_DELETE' && obj && (!r.deletedAt || r.deletedAt <= graceCutoff)) {
      findings.push({
        kind: 'stale-object',
        detail: `PENDING_DELETE row ${r.id} still has object "${r.path}" in ${r.bucket} (queued deletion never finished)`,
        fix: 'delete-object',
        rowId: r.id,
        objectPath: r.path,
      });
    }
    for (const reason of rowInvariants(r)) {
      findings.push({ kind: 'invariant-violation', detail: `row ${r.id}: ${reason}`, fix: 'none', rowId: r.id });
    }
  }

  // Objects vs rows (only objects older than the grace period; a fresh object
  // may belong to an upload whose row is milliseconds away).
  for (const [bucket, objs] of Object.entries(objectsByBucket)) {
    for (const o of objs.values()) {
      if (rowPaths.has(`${bucket}:${o.path}`)) continue;
      if (o.createdAt && o.createdAt > graceCutoff) continue; // possibly in-flight
      findings.push({
        kind: 'orphan-object',
        detail: `object "${o.path}" in ${bucket} has no database row`,
        fix: 'delete-object',
        objectPath: o.path,
      });
    }
  }

  // Reservations past TTL.
  for (const r of input.reservations) {
    if (r.expiresAt <= input.now) {
      findings.push({
        kind: 'expired-reservation',
        detail: `reservation ${r.id} (${r.bytes} B) expired at ${r.expiresAt.toISOString()}`,
        fix: 'delete-reservation',
        reservationId: r.id,
      });
    }
  }

  return findings;
}
