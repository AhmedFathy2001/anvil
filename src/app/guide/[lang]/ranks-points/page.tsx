import type { Metadata } from 'next';
import RanksPointsGuide, { ranksPointsGuideMetadata } from '../../_pages/RanksPointsGuide';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return ranksPointsGuideMetadata((await params).lang);
}

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  return <RanksPointsGuide lang={(await params).lang} />;
}
