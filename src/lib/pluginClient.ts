// Which RuneLite plugin a token belongs to, and which plugin each route lets in.
//
// Two plugins sign in to Anvil: the Anvil plugin (boards, tiles, feed, Discord posts) and Anvil Reel
// (scene recorder, live, OBS clips, stream privacy). Each sign-in mints a token for ONE of them
// (plugin_links.client, drizzle/0363). A token only opens the routes its plugin uses:
//
//   - every route takes Anvil tokens unless it says otherwise; a Reel token is refused there
//   - the routes both plugins share (clip and replay uploads, the push ticket, moments, sign out) say so
//     with acceptPluginClients(request, BOTH)
//   - Reel's own routes (/api/reel/*) take Reel tokens only (acceptPluginClients(request, REEL_ONLY))
//
// So a leaked Reel token can't post drops, claim tiles, sync rosters or read a board, and an Anvil
// token can't pose as the character's Reel (which would stand down the Anvil plugin's own clips).
//
// The marking is per Request object, so it can't leak between requests. Pure apart from the WeakMap.

export const PLUGIN_CLIENTS = ['anvil', 'reel'] as const;
export type PluginClient = (typeof PLUGIN_CLIENTS)[number];

export const ANVIL_ONLY: readonly PluginClient[] = ['anvil'];
export const REEL_ONLY: readonly PluginClient[] = ['reel'];
export const BOTH: readonly PluginClient[] = ['anvil', 'reel'];

/** A stored or sent client name → a known client. Anything else (null, an older row) is the Anvil plugin. */
export function readPluginClient(v: unknown): PluginClient {
  return v === 'reel' ? 'reel' : 'anvil';
}

const accepted = new WeakMap<Request, readonly PluginClient[]>();

/** Say which plugins' tokens this request's route takes. Call before any auth helper resolves the token. */
export function acceptPluginClients(request: Request, clients: readonly PluginClient[]): void {
  accepted.set(request, clients);
}

/** The plugins this request's route takes: Anvil only unless the route said otherwise. */
export function acceptedPluginClients(request: Request | null | undefined): readonly PluginClient[] {
  return (request && accepted.get(request)) || ANVIL_ONLY;
}

/** May a token minted for `tokenClient` act on this request? */
export function pluginClientAllowed(tokenClient: PluginClient, request: Request | null | undefined): boolean {
  return acceptedPluginClients(request).includes(tokenClient);
}
