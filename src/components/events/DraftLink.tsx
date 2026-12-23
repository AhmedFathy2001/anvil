import ClanLink from '@/components/ClanLink';

/** The way to a draft that is on: a captain's picks are made on their own team's page, everyone else watches. */
export default function DraftLink({ eventId, seat, className = '' }: { eventId: number; seat: { teamId: number; isCaptain: boolean } | null; className?: string }) {
  return (
    <div className={className}>
      <ClanLink
        href={seat ? `/events/${eventId}/teams/${seat.teamId}` : `/events/${eventId}/draft`}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-accent-green/25 bg-accent-green/15 px-3 text-sm font-medium text-accent-green-light transition-colors hover:bg-accent-green/25"
      >
        <span className="h-2 w-2 rounded-full bg-accent-green-light" />
        {seat?.isCaptain ? 'The draft is on: make your picks' : 'The draft is on: watch it live'}
      </ClanLink>
    </div>
  );
}
