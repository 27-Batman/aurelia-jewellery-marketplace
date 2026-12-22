import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { vendorApplicationSchema } from '@/lib/vendor-schema';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

export async function POST(req: Request) {
  // Approved application-creation limits (shared across all intake paths).
  const ip = clientIp(req);
  const per10 = rateLimit(`app:create:${ip}`, 5, 10 * 60_000);
  if (!per10.ok) {
    const t = tooMany(per10.retryAfter, 'Too many applications from this address. Please try again shortly.');
    return NextResponse.json(t.body, t.init);
  }
  const perDay = rateLimit(`app:day:${ip}`, 15, 24 * 60 * 60_000);
  if (!perDay.ok) {
    const t = tooMany(perDay.retryAfter, 'Daily application limit reached. Please try again tomorrow.');
    return NextResponse.json(t.body, t.init);
  }

  const body = await req.json().catch(() => null);
  const parsed = vendorApplicationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', fields: parsed.error.flatten().fieldErrors }, { status: 422 });
  }
  const { files, panVat, ...rest } = parsed.data;
  try {
    await db.shopApplication.create({ data: { ...rest, panVat: panVat || null, files: files ?? undefined, submittedAt: new Date() } }); // legacy path submits immediately
  } catch {
    return NextResponse.json({ error: 'Could not save your application. Please try again.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true }, { status: 201 });
}
