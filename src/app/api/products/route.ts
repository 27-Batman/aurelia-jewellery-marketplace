import { NextResponse } from 'next/server';
import { listProductsBySlugs } from '@/lib/queries';

export async function GET(req: Request) {
  const slugs = (new URL(req.url).searchParams.get('slugs') ?? '').split(',').filter(Boolean).slice(0, 50);
  if (!slugs.length) return NextResponse.json([]);
  return NextResponse.json(await listProductsBySlugs(slugs));
}
