import { redirect } from 'next/navigation';

/** The People search covers past character names now, so there is one box; this address keeps working. */
export default async function StaffFindCharacterPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  redirect(`/staff/people${typeof q === 'string' && q ? `?q=${encodeURIComponent(q)}` : ''}`); // clan-prefix: platform -- /staff lives on the apex
}
