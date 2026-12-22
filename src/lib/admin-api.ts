import 'server-only';
import { NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { randomBytes } from 'node:crypto';
import { apiStaff, type Staff } from './auth';
import { db } from './queries';

/** Categories and homepage collections share one shape; `kind` is "categories" or "collections". */
export const model = (kind: string) => (kind === 'categories' ? db.category : kind === 'collections' ? db.collection : null);

export const err = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

/** Returns the signed-in staff member, or a ready-made 401/403 response. */
export async function guard(role?: 'ADMIN'): Promise<Staff | NextResponse> {
  const s = await apiStaff();
  if (!s) return err('Please sign in again.', 401);
  if (role && s.role !== role) return err('Only the super admin can do this.', 403);
  return s;
}
export const isRes = (x: unknown): x is NextResponse => x instanceof NextResponse;

/** Make public pages pick up admin changes immediately. */
export const publish = () => { revalidateTag('catalog'); revalidatePath('/', 'layout'); };

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
export const uniqueSlug = (s: string) => `${slugify(s)}-${randomBytes(2).toString('hex')}`;
