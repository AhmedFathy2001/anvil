import { redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';

/** The coffer is a section of Money now (app/admin/money). ?pot= carries over. */
export default async function CofferMoved({ searchParams }: { searchParams: Promise<{ pot?: string }> }) {
  const { pot } = await searchParams;
  redirect(await clanHref(pot ? `/admin/money?pot=${encodeURIComponent(pot)}` : '/admin/money'));
}
