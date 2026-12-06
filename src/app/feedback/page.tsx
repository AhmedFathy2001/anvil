import ClanLink from '@/components/ClanLink';

export const dynamic = 'force-dynamic';

const FORMS = [
  { href: '/feedback/bug', title: 'Report a bug', text: 'Something broke or looks wrong. Steps and a screenshot help most.' },
  { href: '/feedback/general', title: 'Send feedback', text: 'How Anvil is going for you: what works and what annoys you.' },
  { href: '/feedback/feature', title: 'Request a feature', text: 'Something you wish Anvil did. Vote on what others asked for too.' },
];

// The front door to the three forms. Each also has its own address, for sending one form alone.
export default function FeedbackPage() {
  return (
    <div className="mx-auto max-w-2xl py-4 sm:py-8">
      <h1 className="display mb-1 text-3xl font-semibold text-gold sm:text-4xl">Feedback &amp; bug reports</h1>
      <p className="mb-6 text-sm text-text-muted">Pick what you want to send. No account needed.</p>
      <div className="grid gap-3">
        {FORMS.map((f) => (
          <ClanLink key={f.href} href={f.href} className="block rounded-xl border border-card-border bg-card-bg p-5 transition-colors hover:border-gold/40 hover:bg-card-bg-hover">
            <p className="font-semibold text-gold">{f.title}</p>
            <p className="mt-1 text-sm text-text-muted">{f.text}</p>
          </ClanLink>
        ))}
      </div>
    </div>
  );
}
