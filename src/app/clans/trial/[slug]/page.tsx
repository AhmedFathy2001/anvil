import { redirect } from 'next/navigation';

// Moved: the trial is a step of joining (app/clans/join). Old notices and Discord messages land here.
export default async function Moved({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/clans/join/${encodeURIComponent((await params).slug)}`);
}
