/**
 * A streamer's video channels for their stream page (server only). Reuses the site's own creator
 * platform links and live checks, nothing parallel:
 *
 *   Twitch, Kick   the identity links settings > Connected accounts keeps (user_twitch_links,
 *                  user_kick_links: lib/connectedAccounts), live now from lib/connectedLive (Helix
 *                  /streams and Kick's /channels on app tokens, batched, cached a minute). Kick's live
 *                  answer also gives the real slug the player needs.
 *   YouTube        no API (it needs app verification): the video the streamer pasted for this stream
 *                  (replay_streams.youtube_video_id) is embedded by its id; with none, a linked YouTube
 *                  channel is a link out ("Open on YouTube") and nothing plays here.
 *
 * Only links the streamer shows on their profile are offered: a channel they keep to themselves never
 * appears on their stream page either.
 */

import { connectedAccountsForUser, withLive } from '@/lib/connectedAccounts';
import { kickSlugFor } from '@/lib/connectedAccountsRules';

import { orderChannels, youTubeChannelUrl, youTubeWatchUrl, type StreamChannel } from './embed';

export { youTubeVideoIdFrom } from './embed';

const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** The kick slug in a https://kick.com/<slug> URL. */
const kickSlugOf = (url: string | null): string | null => {
  const m = url ? /^https:\/\/kick\.com\/([a-z0-9_-]{1,40})$/.exec(url) : null;
  return m ? m[1] : null;
};

/**
 * The channels a stream page offers, live first. Never throws: a failed read is no channels, and the
 * page is the game layer alone.
 */
export async function streamChannels(stream: { userId: number; youtubeVideoId?: string | null }): Promise<StreamChannel[]> {
  try {
    const { links } = await connectedAccountsForUser(stream.userId);
    const shown = links.filter((l) => l.showOnProfile && (l.platform === 'twitch' || l.platform === 'kick' || l.platform === 'youtube'));
    const live = await withLive(shown);
    const out: StreamChannel[] = [];
    for (const l of live) {
      if (l.platform === 'twitch') {
        const login = l.handle.toLowerCase();
        if (TWITCH_LOGIN.test(login)) out.push({ platform: 'twitch', handle: login, live: l.live, embedId: l.live ? login : null, url: l.url });
      } else if (l.platform === 'kick') {
        const slug = kickSlugOf(l.url) ?? kickSlugFor(l.handle);
        if (slug) out.push({ platform: 'kick', handle: l.handle, live: l.live, embedId: l.live ? slug : null, url: l.url });
      } else if (l.platform === 'youtube') {
        const vid = stream.youtubeVideoId && YT_ID.test(stream.youtubeVideoId) ? stream.youtubeVideoId : null;
        out.push({ platform: 'youtube', handle: l.handle, live: !!vid, embedId: vid, url: vid ? youTubeWatchUrl(vid) : (l.platformId ? youTubeChannelUrl(l.platformId) : l.url) });
      }
    }
    // A video pasted with no YouTube channel linked still plays (the streamer named it for their own stream).
    if (!out.some((c) => c.platform === 'youtube') && stream.youtubeVideoId && YT_ID.test(stream.youtubeVideoId)) {
      out.push({ platform: 'youtube', handle: 'YouTube', live: true, embedId: stream.youtubeVideoId, url: youTubeWatchUrl(stream.youtubeVideoId) });
    }
    return orderChannels(out);
  } catch {
    return [];
  }
}
