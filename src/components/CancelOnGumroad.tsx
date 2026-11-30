import { manageUrl } from '@/lib/gumroadLinks';

/**
 * The one-click way to cancel ONE membership: its own Gumroad manage page. Gumroad's API has no cancel
 * call, so this is as close as Anvil can get. Show it only to the person who holds the membership
 * (lib/cancelListRules heldBy): it is their subscription.
 */
export default function CancelOnGumroad({ subscriptionId, label = 'Cancel this one on Gumroad', hint = true }: { subscriptionId: string; label?: string; hint?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <a
        href={manageUrl(subscriptionId)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block rounded-lg bg-gold px-3 py-1.5 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light"
      >
        {label}
      </a>
      {hint && <span className="text-[12px] text-text-dim">Gumroad emails a sign-in link to the address you paid with.</span>}
    </span>
  );
}
