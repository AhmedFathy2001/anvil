import type { Metadata } from 'next';
import ClipsGuide, { clipsGuideMetadata } from '../_pages/ClipsGuide';
import { DEFAULT_LOCALE } from '../_i18n';

// Reads this deployment's own address and settings through the shared dictionary path, so no static render.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return clipsGuideMetadata(DEFAULT_LOCALE);
}

export default function Page() {
  return <ClipsGuide lang={DEFAULT_LOCALE} />;
}
