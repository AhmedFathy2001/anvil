import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { handleGuideImageUpload } from '@/lib/guideUpload';
import { rateLimit, rateLimitByKey } from '@/lib/rate-limit';

// Screenshots for a bug report or a feature request. Open to anyone, like the forms: a signed-in
// person is limited per person, everyone else per address. Images only, metadata stripped
// (lib/guideUpload), under feedback/ where an operator can find and clear them.
export async function POST(request: Request) {
  const user = await verifyUser();
  const rl = user
    ? await rateLimitByKey('feedback-upload', String(user.userId), { limit: 30, windowMs: 3_600_000 })
    : await rateLimit(request, 'feedback-upload-anon', { limit: 12, windowMs: 3_600_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Upload limit reached for this hour.' }, { status: 429 });
  return handleGuideImageUpload(request, user ? `feedback/u${user.userId}` : 'feedback/anon');
}
