import 'server-only';
import { Prisma, type Prisma as PrismaTypes } from '@prisma/client';
import { db } from './queries';

/** Thrown when a media reference cannot be taken (deleting/queued media) — routes answer 409. */
export class MediaReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaReferenceError';
  }
}

export type MediaRef = { kind: string; label: string };

/**
 * Every place a public image URL can be stored. If a MediaAsset URL appears here it
 * must not be deleted (breaking-image prevention), and legacy URLs that match no
 * asset row (seed Unsplash images) are simply not found by the asset queries.
 * `tx` lets the caller run the scan inside the same transaction as the row lock.
 */
export async function findMediaReferences(tx: PrismaTypes.TransactionClient, url: string): Promise<MediaRef[]> {
  const refs: MediaRef[] = [];
  const [products, shops, cats, cols, contents, apps] = await Promise.all([
    tx.product.findMany({ where: { images: { has: url } }, select: { name: true } }),
    tx.shop.findMany({ where: { OR: [{ logoUrl: url }, { coverUrl: url }] }, select: { name: true } }),
    tx.category.findMany({ where: { image: url }, select: { name: true } }),
    tx.collection.findMany({ where: { image: url }, select: { name: true } }),
    tx.siteContent.findMany({ select: { key: true, value: true } }),
    tx.shopApplication.findMany({ select: { shopName: true, files: true } }),
  ]);
  for (const p of products) refs.push({ kind: 'product', label: p.name });
  for (const s of shops) refs.push({ kind: 'shop', label: s.name });
  for (const c of cats) refs.push({ kind: 'category', label: c.name });
  for (const c of cols) refs.push({ kind: 'collection', label: c.name });
  for (const c of contents) if (JSON.stringify(c.value ?? null).includes(url)) refs.push({ kind: 'homepage content', label: c.key });
  for (const a of apps) if (a.files && JSON.stringify(a.files).includes(url)) refs.push({ kind: 'application', label: a.shopName });
  return refs;
}

/**
 * Concurrency-safe reference guard (PostgreSQL row lock).
 *
 * MUST be called inside the transaction that writes the referencing entity row, and
 * BEFORE that write. It locks every MediaAsset row matching the URLs (always in id
 * order — deadlock-free) with SELECT … FOR UPDATE and requires status = ACTIVE.
 *
 * Serialisation proof: a concurrent DELETE locks the SAME asset row first, so exactly
 * one of the two wins:
 *  - reference-write wins  -> delete waits, then sees the new reference -> 409;
 *  - delete wins           -> reference-write sees status != ACTIVE   -> 409.
 * There is no check-then-write gap.
 */
export async function assertMediaReferenceable(
  tx: PrismaTypes.TransactionClient,
  urls: readonly (string | null | undefined)[] | null | undefined,
): Promise<void> {
  const clean = [...new Set((urls ?? []).filter((u): u is string => !!u))];
  if (!clean.length) return;
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id, status FROM "MediaAsset" WHERE url IN (${Prisma.join(clean)}) ORDER BY id FOR UPDATE`;
  const blocked = rows.filter((r) => r.status !== 'ACTIVE');
  if (blocked.length) throw new MediaReferenceError('That image is queued for removal and cannot be used.');
}
