import type { Metadata } from 'next';
import ClipsGuide, { clipsGuideMetadata } from '../../_pages/ClipsGuide';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return clipsGuideMetadata((await params).lang);
}

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  return <ClipsGuide lang={(await params).lang} />;
}
