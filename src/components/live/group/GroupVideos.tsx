'use client';

import type { ReactNode } from 'react';

import { EmbedPlayer } from '@/components/liveLayer/LiveEmbed';
import type { GroupMemberView, GroupVideo } from '@/lib/liveGroupRules';

/**
 * Each player's own video. Group view calls it for the picked player with `playing: true` (the one video that
 * plays, with sound) and for everyone else with `playing: false` (a still: never a second player). The default
 * (embedVideo) plays the picked one in the live layer's EmbedPlayer when their channel is live here.
 */
export type GroupVideoRender = (video: GroupVideo, opts: { playing: boolean; member: GroupMemberView }) => ReactNode;

/** The default render: the picked player's live channel in EmbedPlayer; everyone else, and a channel not live, a still. */
export const embedVideo: GroupVideoRender = (video, { playing }) =>
  playing && video.embedId ? (
    <div className="absolute inset-0">
      <EmbedPlayer key={`${video.platform}:${video.embedId}`} channel={{ platform: video.platform, handle: video.handle, live: true, embedId: video.embedId, url: video.url }} />
    </div>
  ) : (
    <VideoStill video={video} big={playing} label={LABELS[video.platform]} />
  );

const LABELS: Record<GroupVideo['platform'], string> = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick' };

const PLATFORM_COLOUR: Record<GroupVideo['platform'], string> = { twitch: '#a970ff', youtube: '#ff5a50', kick: '#53fc18' };

/** The right-hand column of group view (canvas C3a): the picked player's video big, the others' as small stills; a click picks that player. */
export default function GroupVideos({
  members,
  picked,
  colourOf,
  onPick,
  render = embedVideo,
  labels,
}: {
  members: readonly GroupMemberView[];
  picked: GroupMemberView | null;
  colourOf: (userId: number) => string;
  onPick: (userId: number) => void;
  render?: GroupVideoRender;
  labels: Record<string, string>;
}) {
  const withVideo = members.filter((m) => m.video);
  if (!withVideo.length) return null;
  const others = withVideo.filter((m) => m.userId !== picked?.userId);
  return (
    <aside className="flex w-full shrink-0 flex-col gap-2.5 lg:w-[340px]" data-testid="group-videos">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Their own videos</p>
      {picked && picked.video ? (
        <div className="relative aspect-video overflow-hidden rounded-[10px] border-2 bg-black" style={{ borderColor: colourOf(picked.userId) }} data-testid="group-video-big">
          {render ? render(picked.video, { playing: true, member: picked }) : <VideoStill video={picked.video} big label={labels[picked.video.platform]} />}
          <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-md bg-black/70 px-2 py-0.5 text-[11.5px] font-semibold text-white">
            <span className="h-2 w-2 rounded-sm" style={{ background: PLATFORM_COLOUR[picked.video.platform] }} />
            {picked.name} on {labels[picked.video.platform]}
          </span>
        </div>
      ) : (
        picked && <p className="text-xs text-text-muted">{picked.name} isn&rsquo;t streaming a video. You see them in the 3D scene only.</p>
      )}
      {others.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {others.map((m) => (
            <button key={m.userId} type="button" onClick={() => onPick(m.userId)} aria-label={`Watch ${m.name}`} className="relative block aspect-video overflow-hidden rounded-lg border-2 border-card-border bg-black p-0 hover:border-gold/50" data-testid="group-video-tile">
              {render ? render(m.video!, { playing: false, member: m }) : <VideoStill video={m.video!} label={labels[m.video!.platform]} />}
              <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 text-[10.5px] font-semibold text-white">
                <span className="h-[7px] w-[7px] rounded-sm" style={{ background: PLATFORM_COLOUR[m.video!.platform] }} />
                {m.name}
              </span>
              <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 text-[10px] text-white/85">{labels[m.video!.platform]}</span>
            </button>
          ))}
        </div>
      )}
      <p className="text-[11.5px] leading-relaxed text-text-muted">Each video is that player&rsquo;s own, on their platform. Picking a player switches the 3D view and the big video together.</p>
    </aside>
  );
}

/** A video not playing here: a still in the platform's colour, and the way to their channel. */
function VideoStill({ video, big = false, label }: { video: GroupVideo; big?: boolean; label: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[radial-gradient(circle_at_50%_40%,#2a2420,#0c0a09)] text-center">
      {big && (
        <a href={video.url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-gold hover:underline">
          Watch on {label}
        </a>
      )}
      <span className="text-[10.5px] text-white/50">{video.handle}</span>
    </div>
  );
}
