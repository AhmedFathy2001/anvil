/**
 * Who may do what with a recorded session (lib/replaySession), pure. A recording is its owner's; the
 * mods of their creator space (lib/liveViewerRules isModRole) may watch and edit it (cut clips, save
 * versions on top). Others watch it as its owner chose: private (nobody), public, clan (members of
 * the clan it was shared to) or link (whoever has its 16-letter code). Only the owner downloads the
 * original, changes who may watch, or deletes it. Edits never touch the original: they are clips and
 * versions (replay_sequences rows) made on top of it.
 */
import { isModRole } from './liveViewerRules';

export const RECORDING_VISIBILITIES = ['private', 'public', 'clan', 'link'] as const;
export type RecordingVisibility = (typeof RECORDING_VISIBILITIES)[number];

export const RECORDING_VISIBILITY_LABELS: Record<RecordingVisibility, string> = {
  private: 'Only me and my mods',
  public: 'Anyone',
  clan: 'My clan',
  link: 'Anyone with the link',
};

/** The stored column (null and anything unknown: private). */
export function readRecordingVisibility(v: unknown): RecordingVisibility {
  return typeof v === 'string' && (RECORDING_VISIBILITIES as readonly string[]).includes(v) ? (v as RecordingVisibility) : 'private';
}

export interface RecordingParty {
  ownerId: number;
  visibility: RecordingVisibility;
  /** Its owner is banned or erased: nobody else sees it. */
  ownerHidden: boolean;
}

export interface RecordingViewer {
  userId: number | null;
  /** Their role on the owner's creator space (null: none). */
  modRole: string | null;
  /** In the clan it was shared to. */
  insider: boolean;
  /** Came with its link code (and it matched). */
  viaCode: boolean;
}

export interface RecordingRights {
  watch: boolean;
  /** Cut clips, save and change versions. */
  edit: boolean;
  /** Download the original, change who may watch, delete it. */
  owner: boolean;
}

const NONE: RecordingRights = { watch: false, edit: false, owner: false };

export function recordingRights(r: RecordingParty, v: RecordingViewer): RecordingRights {
  const owner = v.userId != null && v.userId === r.ownerId;
  if (owner) return { watch: true, edit: true, owner: true };
  if (r.ownerHidden) return NONE;
  if (v.userId != null && isModRole(v.modRole)) return { watch: true, edit: true, owner: false };
  const watch = r.visibility === 'public' || (r.visibility === 'clan' && v.insider) || (r.visibility === 'link' && v.viaCode);
  return watch ? { watch: true, edit: false, owner: false } : NONE;
}

/**
 * Who may change or delete a saved version: its owner (the recording's) always; a mod the ones they
 * made themselves.
 */
export function mayChangeVersion(rights: RecordingRights, viewerId: number | null, madeBy: number | null): boolean {
  if (rights.owner) return true;
  return rights.edit && viewerId != null && madeBy === viewerId;
}

/** Where a recording is watched: its page, with the link code when it is shared by link. */
export function recordingPath(id: number, visibility: RecordingVisibility, code: string | null): string {
  return visibility === 'link' && code ? `/replay/session/${id}?k=${code}` : `/replay/session/${id}`;
}

/** A version's menu line: "you" for your own, a mod's name with "(mod)". */
export function versionByline(madeBy: number | null, ownerId: number, viewerId: number | null, name: string | null): string {
  if (madeBy != null && madeBy === viewerId) return 'you';
  if (madeBy == null || madeBy === ownerId) return name ?? 'the owner';
  return `${name ?? 'a mod'} (mod)`;
}

/** A session clip made from this recording: its moment key is "session:<id>:<from ms>" (lib/replaySession cutSession). */
export function isCutOf(sessionId: number, momentKey: unknown): boolean {
  return typeof momentKey === 'string' && momentKey.startsWith(`session:${sessionId}:`);
}
