import { NextResponse } from 'next/server';

import { verifyAdmin } from '@/lib/auth';
import { searchGear } from '@/lib/rankGearItems';

// GET ?q=  wearable items whose name has q in it, for a gear check line.
export async function GET(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  return NextResponse.json({ items: searchGear(new URL(request.url).searchParams.get('q') ?? '') });
}
