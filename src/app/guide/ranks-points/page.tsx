import type { Metadata } from 'next';
import RanksPointsGuide, { ranksPointsGuideMetadata } from '../_pages/RanksPointsGuide';
import { DEFAULT_LOCALE } from '../_i18n';

// Reads clan-specific settings through the shared dictionary path, so no static render.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return ranksPointsGuideMetadata(DEFAULT_LOCALE);
}

export default function Page() {
  return <RanksPointsGuide lang={DEFAULT_LOCALE} />;
}
