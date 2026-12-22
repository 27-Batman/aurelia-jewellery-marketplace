/**
 * Client-side helpers for the media library (used by the admin/vendor panels and
 * the media picker dialog). Plain fetch wrappers with the shared response
 * contract: `{ ok, text }` — a 401 redirects to /login like `useApi` does.
 * No secrets here; everything talks to same-origin API routes.
 */

export type ClientResult = { ok: boolean; text: string };

async function handle(r: Response, okText: string): Promise<ClientResult> {
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) {
    window.location.href = '/login';
    return { ok: false, text: 'Please sign in again.' };
  }
  if (!r.ok) return { ok: false, text: j.error ?? 'Something went wrong.' };
  return { ok: true, text: okText };
}

/** Uploads one image to POST /api/media (5 MB client pre-check; server re-validates). */
export async function uploadMediaFile(file: File, shopId?: string | null): Promise<ClientResult> {
  if (file.size > 5 * 1024 * 1024) return { ok: false, text: 'That image is too large (5 MB maximum).' };
  const fd = new FormData();
  fd.set('file', file);
  if (shopId) fd.set('shopId', shopId);
  const r = await fetch('/api/media', { method: 'POST', body: fd });
  return handle(r, 'Image uploaded.');
}

/** Deletes a media asset (the server refuses with 409 while still referenced). */
export async function deleteMediaAsset(id: string): Promise<ClientResult> {
  const r = await fetch(`/api/media/${id}`, { method: 'DELETE' });
  return handle(r, 'Image deleted.');
}
