import { NextResponse } from 'next/server';

import { verifyAdmin } from '@/lib/auth';
import { clogItemLabels } from '@/lib/clogDataset';

// GET ?q=  collection log items whose name has q in it, for a "has X in the collection log" need.
export async function GET(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase();
  if (q.length < 2) return NextResponse.json({ items: [] });
  const items: { id: number; name: string }[] = [];
  for (const [id, name] of clogItemLabels()) {
    if (name.toLowerCase().includes(q)) items.push({ id, name });
    if (items.length >= 40) break;
  }
  return NextResponse.json({ items });
}
