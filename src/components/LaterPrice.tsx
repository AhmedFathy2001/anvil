import { earlyBird, laterPriceText, LATER_PRICE_LABEL } from '@/lib/plans';

/**
 * The price after early access, beside today's: a muted, struck-through "$5.98/mo after early access"
 * (lib/plans laterPrice; EARLY_BIRD_LATER_MULTIPLIER). It is the real FUTURE price, so it is always
 * labelled "after early access", never as a former price. Renders nothing when early-bird is off or
 * the price is free or negotiated. Server component: the config is read from the server's env.
 *
 * `own`: the viewer's own running membership. When the price-lock promise is on they keep today's
 * price, so the later one would not apply to them and is not shown.
 */
export default function LaterPrice({
  amount,
  per = '/mo',
  whole = false,
  own = false,
  className = '',
}: {
  /** Today's price, in the same unit as `per` (monthly, yearly, or per month billed yearly). */
  amount: number | null | undefined;
  /** What follows the price: "/mo", " a year", " a month". */
  per?: string;
  /** Supporter's whole-dollar style ("$2" rather than "$2.00"). */
  whole?: boolean;
  own?: boolean;
  className?: string;
}) {
  const text = laterPriceText(amount, { whole });
  if (text == null) return null;
  if (own && earlyBird()?.lock) return null;
  return (
    <span className={`inline-block text-[11.5px] leading-snug text-text-dim ${className}`}>
      <s className="font-mono tabular-nums decoration-text-dim/70">{text}</s>
      {per} {LATER_PRICE_LABEL}
    </span>
  );
}
