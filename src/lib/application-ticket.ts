import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Anonymous application upload tickets (Revision 3 lifecycle).
 *
 * A draft application returns a random ticket exactly once; every subsequent
 * anonymous call (document upload, finalize) presents it in `x-upload-ticket`.
 * Only the SHA-256 hash is stored, comparison is constant-time, and the hash is
 * cleared one-way when the draft is finalized.
 */

export const TICKET_TTL_MS = 24 * 60 * 60 * 1000; // drafts stay uploadable for 24 h

export const TICKET_HEADER = 'x-upload-ticket';

export function hashTicket(ticket: string): string {
  return createHash('sha256').update(ticket).digest('hex');
}

export function issueTicket(): { ticket: string; hash: string; expiresAt: Date } {
  const ticket = randomBytes(32).toString('base64url');
  return { ticket, hash: hashTicket(ticket), expiresAt: new Date(Date.now() + TICKET_TTL_MS) };
}

/** Constant-time check of a presented ticket against the stored hash (never logs either value). */
export function ticketMatches(storedHash: string | null, ticket: string | null): boolean {
  if (!storedHash || !ticket) return false;
  const a = Buffer.from(storedHash, 'utf8');
  const b = Buffer.from(hashTicket(ticket), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Reads the ticket from a request (missing header => null). */
export function ticketFrom(req: Request): string | null {
  const t = req.headers.get(TICKET_HEADER)?.trim();
  return t || null;
}
