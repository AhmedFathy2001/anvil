import ClanLink from '@/components/ClanLink';
import { joinSentence, joinSteps, type JoinFlowEvent } from '@/lib/joinFlow';

/**
 * The way in as this board has it set (lib/joinFlow), step by step, with the sentence players read on
 * the event page. Each step links to the setting below that changes it.
 */
export default function JoinStepsCard({ eventId, event, limited = false }: { eventId: number; event: JoinFlowEvent; /** No fee, Players & teams or Sign-ups pages to open. */ limited?: boolean }) {
  const steps = joinSteps(event);
  const here = `/admin/events/${eventId}/settings`;
  const anchor: Record<string, string> = { join: `${here}#who-gets-added`, ok: `${here}#straight-in`, pay: `${here}#fee`, team: `${here}#placement`, play: `/admin/events/${eventId}/settings#schedule` };
  return (
    <section id="join-steps" className="scroll-mt-28 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        How players join
      </h2>
      <p className="mt-1 text-sm text-text-muted">
        Players read: <span className="text-foreground/90">{joinSentence(event)}</span>
      </p>
      <ol className="mt-4 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
        {steps.map((s, i) => {
          const href = anchor[s.key];
          const body = (
            <>
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gold/80">
                {i + 1}. {s.name}
              </span>
              <span className="mt-0.5 block text-[13px] font-medium leading-snug">{s.staff}</span>
              {s.note && <span className="mt-0.5 block text-[12px] leading-snug text-text-muted">{s.note}</span>}
            </>
          );
          return (
            <li key={s.key} className="min-w-0">
              {limited && s.key === 'pay' ? (
                <div className="h-full rounded-lg border border-card-border bg-brown-dark/40 px-3 py-2.5">{body}</div>
              ) : (
                <ClanLink href={href} className="block h-full rounded-lg border border-card-border bg-brown-dark/40 px-3 py-2.5 hover:border-gold/40">
                  {body}
                </ClanLink>
              )}
            </li>
          );
        })}
      </ol>
      {!limited && <p className="mt-3 text-[13px] text-text-muted">
        Who is waiting, who has paid and who is on which team:{' '}
        <ClanLink href={`/admin/events/${eventId}/players`} className="text-gold hover:underline">
          Players & teams
        </ClanLink>
        . What people answered and their fee proof:{' '}
        <ClanLink href={`/admin/events/${eventId}/signups`} className="text-gold hover:underline">
          Sign-ups
        </ClanLink>
        .
      </p>}
    </section>
  );
}
