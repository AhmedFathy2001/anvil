// Little pictures in the bot's own messages. A message can't show a picture beside a line of text, but it
// can show an emoji, and a Discord application may hold up to 2,000 of its own that work in every server
// it is in. The ones a message needs are added the first time it needs them, from the site's own icons
// (lib/assetCache). No emoji is fine: the message is the same without it.

import { createHash } from 'node:crypto';

import { getAssetByPath } from '@/lib/assetCache';
import { discordRest } from '@/lib/discord-roles';
import { log } from '@/lib/logger';

export interface AppEmoji {
  id: string;
  name: string;
}
export interface EmojiWanted {
  /** Shown when somebody hovers over it, so a real name: "vorkath". See emojiName. */
  name: string;
  /** One of our own icon addresses (/img/…). */
  url: string;
}

const LIST_FOR_MS = 10 * 60_000;
/** Discord's limit for one picture. */
const MAX_BYTES = 256 * 1024;
/** New ones added for one message at most; the rest come with its next update. */
const MOST_AT_ONCE = 40;

interface App {
  appId: string;
  emojis: Map<string, AppEmoji>;
  at: number;
}
const apps = new Map<string, App>();
const failed = new Map<string, number>();
/** One message at a time adds new ones; the others take what is there already. */
let adding = false;

/** Discord takes 2 to 32 letters, numbers and underscores. */
export function emojiName(raw: string): string {
  const name = raw.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  return name.length >= 2 ? name : `icon_${name}`;
}

const keyOf = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 16);

async function appOf(token: string, fresh = false): Promise<App | null> {
  const key = keyOf(token);
  const kept = apps.get(key);
  if (kept && !fresh && Date.now() - kept.at < LIST_FOR_MS) return kept;
  let appId = kept?.appId;
  if (!appId) {
    const me = await discordRest(token, '/applications/@me');
    appId = me.ok ? ((await me.json()) as { id?: string }).id : undefined;
    if (!appId) return null;
  }
  const res = await discordRest(token, `/applications/${appId}/emojis`);
  if (!res.ok) return kept ?? null;
  const items = ((await res.json()) as { items?: AppEmoji[] }).items;
  if (!Array.isArray(items)) return null;
  const app = { appId, emojis: new Map(items.map((e) => [e.name, { id: e.id, name: e.name }])), at: Date.now() };
  apps.set(key, app);
  return app;
}

/** The emojis for these icons, by name, adding any the app doesn't have yet. Never throws; what can't be had is left out. */
export async function appEmojis(token: string, wanted: EmojiWanted[]): Promise<Map<string, AppEmoji>> {
  const out = new Map<string, AppEmoji>();
  try {
    const app = await appOf(token);
    if (!app) return out;
    const missing: EmojiWanted[] = [];
    for (const w of new Map(wanted.map((x) => [x.name, x])).values()) {
      const have = app.emojis.get(w.name);
      if (have) out.set(w.name, have);
      else if ((failed.get(w.name) ?? 0) < Date.now()) missing.push(w);
    }
    if (!missing.length || adding) return out;
    adding = true;
    try {
      for (const w of missing.slice(0, MOST_AT_ONCE)) {
        const made = await add(token, app, w);
        if (made) out.set(w.name, made);
        else failed.set(w.name, Date.now() + LIST_FOR_MS);
      }
    } finally {
      adding = false;
    }
  } catch (err) {
    log.warn('discord-emojis.failed', {}, err);
  }
  return out;
}

async function add(token: string, app: App, w: EmojiWanted): Promise<AppEmoji | null> {
  const asset = await getAssetByPath(w.url);
  if (!asset || asset.bytes.byteLength > MAX_BYTES || !/^image\/(png|gif|webp|jpeg)$/.test(asset.contentType)) return null;
  const res = await discordRest(token, `/applications/${app.appId}/emojis`, {
    method: 'POST',
    body: JSON.stringify({ name: w.name, image: `data:${asset.contentType};base64,${asset.bytes.toString('base64')}` }),
  });
  if (res.ok) {
    const e = (await res.json()) as AppEmoji;
    if (!e.id) return null;
    app.emojis.set(w.name, { id: e.id, name: w.name });
    return { id: e.id, name: w.name };
  }
  // Another copy of the site may have added it a moment ago.
  const again = res.status === 400 ? (await appOf(token, true))?.emojis.get(w.name) : undefined;
  if (!again) log.warn('discord-emojis.add-failed', { name: w.name, status: res.status });
  return again ?? null;
}
