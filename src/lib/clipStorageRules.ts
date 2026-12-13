// Clip video storage: the quota per person and what happens past it. Pure (no database, no storage):
// lib/clipStorage reads and acts, lib/clipVideo stores. Tests: tests/clip-storage.test.ts.
//
// A person's OBS clip videos are kept in our object storage (R2), and they count toward one budget by
// their own Supporter tier. Past it nothing is silent: a warning at 80%, another at 100%, and only after
// a 7-day grace from first going over do the OLDEST UNPINNED videos expire (deleted from storage, the
// clip card and its scene replay kept). Pinned clips are never expired, so a pin that would pass the
// budget is refused, and so is an upload that nothing can be expired to make room for.

import type { SupporterTierId } from './supporterTiers.ts';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** Who gets which budget: everyone free, more for the PERSON's own Supporter tier. */
export type ClipStorageTier = 'free' | SupporterTierId;

/** The storage budget per tier, in bytes (the one table to change). */
export const CLIP_STORAGE_QUOTA: Record<ClipStorageTier, number> = {
  free: 5 * GB,
  supporter: 15 * GB,
  champion: 30 * GB,
  patron: 60 * GB,
};

/** The budget for a tier; no tier (or one we don't know) is free. */
export function clipStorageQuota(tier: SupporterTierId | null | undefined): number {
  return (tier && CLIP_STORAGE_QUOTA[tier]) || CLIP_STORAGE_QUOTA.free;
}

/** The biggest single video kept (the remuxed original). Bigger ones are posted to Discord only. */
export const CLIP_STORE_MAX_BYTES = 100 * MB;

/** How long someone over their budget has before their oldest unpinned videos expire. */
export const CLIP_EXPIRY_GRACE_MS = 7 * 24 * 60 * 60_000;

/** The warnings, as a share of the budget. */
export const CLIP_WARN_PCTS = [80, 100] as const;
export type ClipWarnPct = 0 | (typeof CLIP_WARN_PCTS)[number];

/** The highest warning line `used` has reached: 0, 80 or 100. */
export function clipStorageLevel(usedBytes: number, quotaBytes: number): ClipWarnPct {
  if (quotaBytes <= 0) return 100;
  let level: ClipWarnPct = 0;
  for (const pct of CLIP_WARN_PCTS) if (usedBytes * 100 >= quotaBytes * pct) level = pct;
  return level;
}

/** One person's standing as stored (clip_storage_state). */
export interface ClipStorageStanding {
  overSince: number | null;
  notifiedPct: ClipWarnPct;
}

/**
 * Their standing after a fresh count, and the warning to send now (null: none). A warning goes once
 * per crossing: rising from below 80 to 100 sends only the 100 one, and falling back under a line
 * lets it be sent again the next time it is crossed. The grace starts the first time they are over
 * and clears as soon as they are not.
 */
export function nextClipStanding(
  prev: ClipStorageStanding,
  usedBytes: number,
  quotaBytes: number,
  now: number,
): { standing: ClipStorageStanding; warn: 80 | 100 | null } {
  const level = clipStorageLevel(usedBytes, quotaBytes);
  const over = usedBytes > quotaBytes;
  const overSince = over ? (prev.overSince ?? now) : null;
  const warn = level > prev.notifiedPct ? (level as 80 | 100) : null;
  return { standing: { overSince, notifiedPct: level }, warn };
}

/** Has their grace run out, so the expiry may act? */
export function clipGraceOver(overSince: number | null, now: number): boolean {
  return overSince != null && now - overSince >= CLIP_EXPIRY_GRACE_MS;
}

/** One stored clip video, as the expiry weighs it. */
export interface StoredClip {
  id: number;
  bytes: number;
  pinned: boolean;
  /** When it was stored, ms. */
  storedAt: number;
}

/**
 * The videos to expire to bring `clips` back within `quotaBytes`: the oldest unpinned first, only as
 * many as it takes. Pinned ones are never picked; when only pinned ones would be left over the budget,
 * every unpinned one goes and the rest stays (uploads are refused instead, see clipUploadRefused).
 */
export function pickClipsToExpire(clips: readonly StoredClip[], quotaBytes: number): number[] {
  let used = clips.reduce((t, c) => t + c.bytes, 0);
  if (used <= quotaBytes) return [];
  const out: number[] = [];
  const oldestFirst = clips.filter((c) => !c.pinned).sort((a, b) => a.storedAt - b.storedAt || a.id - b.id);
  for (const c of oldestFirst) {
    if (used <= quotaBytes) break;
    out.push(c.id);
    used -= c.bytes;
  }
  return out;
}

/** One person's storage as the upload gate weighs it (summed per login, across all their characters). */
export interface ClipUploadFacts {
  used: number;
  pinned: number;
  quota: number;
  /** The new upload's size. */
  incoming: number;
  /** When they first went over (clip_storage_state), ms; null when not over. */
  overSince: number | null;
  now: number;
}

/**
 * May a new video be kept?
 *  - 'ok': it fits, or they are over but within the grace and unpinned videos exist that the expiry
 *    can take to make room for it.
 *  - 'pinned': pinned clips plus this one already pass the budget; nothing may be expired for it.
 *  - 'full': over the budget and the grace has run out; wait for the expiry or delete clips.
 */
export function clipUploadVerdict(f: ClipUploadFacts): 'ok' | 'pinned' | 'full' {
  const incoming = Math.max(0, f.incoming);
  if (f.used + incoming <= f.quota) return 'ok';
  if (f.pinned + incoming > f.quota || f.used - f.pinned <= 0) return 'pinned';
  if (clipGraceOver(f.overSince, f.now)) return 'full';
  return 'ok';
}

/** May this clip be pinned? Not when pinned clips plus this one would pass the budget (pins never expire). */
export function clipPinAllowed(pinnedBytes: number, clipBytes: number, quotaBytes: number): boolean {
  return pinnedBytes + Math.max(0, clipBytes) <= quotaBytes;
}

/** "2.1 GB", "350 MB", "5 GB": one decimal under 10, whole numbers above. */
export function formatClipBytes(bytes: number): string {
  const b = Math.max(0, bytes);
  if (b >= GB) return `${trim(b / GB)} GB`;
  if (b >= MB) return `${trim(b / MB)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}
const trim = (n: number) => (n < 10 ? (Math.round(n * 10) / 10).toString() : Math.round(n).toString());

/** "2.1 GB of 5 GB" and how full the bar is (0..1). */
export function clipStorageSummary(usedBytes: number, quotaBytes: number): { text: string; fill: number; level: ClipWarnPct } {
  return {
    text: `${formatClipBytes(usedBytes)} of ${formatClipBytes(quotaBytes)}`,
    fill: quotaBytes > 0 ? Math.min(1, Math.max(0, usedBytes / quotaBytes)) : 1,
    level: clipStorageLevel(usedBytes, quotaBytes),
  };
}

/** A clip video's object keys: under the owner's folder, a random part nobody can guess or list. */
export function clipObjectKeys(userId: number, random: string): { video: string; poster: string } {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error('bad clip owner');
  if (!/^[A-Za-z0-9_-]{16,}$/.test(random)) throw new Error('clip key needs a long random part');
  return { video: `clips/${userId}/${random}.mp4`, poster: `clips/${userId}/${random}.jpg` };
}

/** The settings link the warnings point at. */
export const CLIP_STORAGE_HREF = '/settings/posts#posts-clips';

/** The words of each notice (user_notices kind 'clip-storage'). */
export function clipStorageNoticeText(
  kind: 'warn80' | 'warn100' | 'expired' | 'refused' | 'full' | 'tape',
  facts: { used: number; quota: number; graceDays?: number; expired?: number; /** false: recording is off for them (lib/recordingSwitch), so no word of replays. */ replays?: boolean },
): { title: string; body: string } {
  const andReplays = facts.replays === false ? '' : ' and replays';
  const of = `${formatClipBytes(facts.used)} of ${formatClipBytes(facts.quota)}`;
  const days = facts.graceDays ?? Math.round(CLIP_EXPIRY_GRACE_MS / 86_400_000);
  switch (kind) {
    case 'warn80':
      return { title: 'Your clip storage is 80% full', body: `Your clip videos use ${of}. Delete clips you don't need, or become a Supporter for more room.` };
    case 'warn100':
      return {
        title: 'Your clip storage is full',
        body: `Your clip videos use ${of}. In ${days} days your oldest unpinned clip videos expire to make room; their cards${andReplays} stay. Delete or pin clips to choose what goes.`,
      };
    case 'expired': {
      const n = facts.expired ?? 0;
      return {
        title: n === 1 ? 'A clip video expired' : `${n} clip videos expired`,
        body: `Your clip storage was over ${formatClipBytes(facts.quota)} for ${days} days, so your oldest unpinned ${n === 1 ? 'video was' : 'videos were'} removed. The clip cards${andReplays} stay.`,
      };
    }
    case 'full':
      return {
        title: 'A clip wasn’t saved: clip storage full',
        body: `Your clip videos use ${of} and the ${days}-day grace is over. Delete clips, or wait for your oldest unpinned videos to expire, to make room.`,
      };
    case 'tape': {
      const n = facts.expired ?? 1;
      return {
        title: n === 1 ? 'An old recording was removed' : `${n} old recordings were removed`,
        body: 'Your recorded sessions share your clip storage, and your clip videos come first. Your oldest recordings went to make room for new ones. Clips you cut from them stay.',
      };
    }
    case 'refused':
      return {
        title: 'A clip wasn’t saved: storage full of pinned clips',
        body: `Your pinned clips use ${of}, and pinned clips never expire. Unpin or delete some to make room for new clips.`,
      };
  }
}
