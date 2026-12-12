/**
 * The tile page header's buttons. They were text-muted words on a hairline border and read as
 * labels, not controls; these have a real edge and a fill in the site's gold palette, and are 44px
 * tall so a thumb can hit them.
 */
const BASE =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';

/** An ordinary action: Arrange, History. */
export const HEADER_BTN = `${BASE} border-gold/35 bg-brown-light/70 text-foreground hover:border-gold/70 hover:bg-gold/10`;

/** The same button when it has bad news (the board balance has warnings). */
export const HEADER_BTN_WARN = `${BASE} border-amber-400/60 bg-amber-400/10 text-amber-100 hover:border-amber-300 hover:bg-amber-400/20`;

/** The one main action: add a tile. */
export const HEADER_BTN_PRIMARY = `${BASE} border-gold bg-gold font-semibold text-brown-dark hover:bg-gold-light`;
