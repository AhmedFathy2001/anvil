'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import Input from '@/components/Input';
import SupporterName from '@/components/SupporterName';
import { WIKI_ASSET_PREFIX } from '@/lib/assetUrls';
import { TIER_MARK_LABELS, mentionsName, splitMentions, type TierMark } from '@/lib/liveChatLook';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import { CHAT_MODE_LABELS, slowLabel } from '@/lib/liveModRules';
import { voteOfLine } from '@/lib/livePollRules';
import { LIVE_MOMENT_COLOURS, agoLabel, type LiveMoment } from '@/lib/liveViewerRules';
import type { ChatLine, ChatState } from '@/lib/streamChat';

import type { RailExtraTab } from '@/components/liveLayer/slots';

import LiveModPanel from './LiveModPanel';
import { LivePollCard, PollStartButton, refreshPoll } from './LivePolls';
import LiveReport, { type ReportTarget } from './LiveReport';

/** Asks the rail to open its "Report this stream" sheet (the watch page's More menu sends it). */
export const LIVE_REPORT_EVENT = 'anvil:live-report';

const TAB = 'relative h-10 shrink-0 whitespace-nowrap px-1 text-[13px] transition-colors';

/** A moment's mark: the bar's diamond, in the same colour. */
export function Diamond({ kind, size = 9 }: { kind: LiveMoment['kind']; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rotate-45 rounded-[1px]" style={{ width: size, height: size, background: LIVE_MOMENT_COLOURS[kind] }} />;
}

type RailTab = 'feed' | 'chat' | 'mod' | `x:${string}`;

/**
 * The live page's side rail: Feed (the moments of what the stream holds, newest first; click one to
 * watch it), Chat (the stream's own chat, lib/streamChat) and, for the streamer and their mods,
 * Moderation (LiveModPanel). A signed-in viewer reports the stream from the flag here, or a line from
 * its Options (LiveReport, laid over the rail). `popout`: the pop-out window's copy, which has no Feed
 * to click and no pop-out button of its own.
 */
export default function LiveRail({
  streamKey,
  moments,
  newestMs,
  onMoment,
  clipCount,
  popout = false,
  onPopOut,
  initialTab = 'chat',
  extraTabs,
  initialExtra,
}: {
  streamKey: string;
  moments: readonly LiveMoment[];
  newestMs: number;
  onMoment?: (m: LiveMoment) => void;
  clipCount?: number;
  popout?: boolean;
  onPopOut?: () => void;
  initialTab?: 'feed' | 'chat';
  /** The Anvil layer's tabs (components/liveLayer), after Feed; `initialExtra` opens on one of them. */
  extraTabs?: RailExtraTab[];
  initialExtra?: string;
}) {
  const [tab, setTab] = useState<RailTab>(popout ? 'chat' : initialExtra && extraTabs?.some((t) => t.id === initialExtra) ? `x:${initialExtra}` : initialTab);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const chat = useStreamChat(streamKey);
  const role = chat.state?.role ?? null;
  // Lost the role (a mod removed): back to the chat.
  const extra = !popout && tab.startsWith('x:') ? extraTabs?.find((t) => `x:${t.id}` === tab) : undefined;
  const shown: RailTab = (tab === 'mod' && !role) || (tab.startsWith('x:') && !extra) ? 'chat' : tab;
  const { markRead, unread: fresh } = chat;
  const unread = shown === 'chat' ? 0 : fresh;
  useEffect(() => {
    if (shown === 'chat' && fresh) markRead();
  }, [shown, markRead, fresh]);
  const newestFirst = [...moments].reverse();
  // The watch page's More menu asks for the same sheet as the flag here.
  useEffect(() => {
    const open = () => setReport({ kind: 'stream' });
    window.addEventListener(LIVE_REPORT_EVENT, open);
    return () => window.removeEventListener(LIVE_REPORT_EVENT, open);
  }, []);

  return (
    <aside className="relative flex h-full min-h-0 flex-col border-l border-card-border bg-brown-dark" data-testid="live-rail">
      <div className={`flex shrink-0 items-center border-b border-card-border px-4 ${extraTabs?.length && !popout ? 'gap-3.5 overflow-x-auto [scrollbar-width:none]' : 'gap-5'}`}>
        <TabButton on={shown === 'chat'} onClick={() => setTab('chat')}>
          Chat
          {unread > 0 && <span className="ml-1.5 rounded-full bg-gold/15 px-1.5 text-[11px] tabular-nums text-gold">{unread}</span>}
        </TabButton>
        {!popout && (
          <TabButton on={shown === 'feed'} onClick={() => setTab('feed')}>
            Feed
          </TabButton>
        )}
        {!popout &&
          extraTabs?.map((t) => (
            <TabButton key={t.id} on={shown === `x:${t.id}`} onClick={() => setTab(`x:${t.id}`)} testid={`live-rail-tab-${t.id}`}>
              {t.label}
            </TabButton>
          ))}
        {role && (
          <TabButton on={shown === 'mod'} onClick={() => setTab('mod')} testid="live-rail-mod-tab">
            Moderation
          </TabButton>
        )}
        <span className="ml-auto flex items-center gap-0.5">
          {/* The pop-out window stands alone, so it wears the module's Beta tag itself. */}
          {popout && <BetaTag className="mr-1.5" />}
          {chat.state?.signedIn && role !== 'owner' && (
            <button
              type="button"
              onClick={() => setReport({ kind: 'stream' })}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-text-muted hover:text-accent-red"
              title="Report this stream to Anvil staff"
              aria-label="Report this stream"
              data-testid="live-report-stream"
            >
              <FlagIcon />
            </button>
          )}
          {onPopOut && (
            <button type="button" onClick={onPopOut} className="inline-flex h-7 w-7 items-center justify-center rounded text-text-muted hover:text-gold" title="Pop out chat (O)" aria-label="Pop out chat">
              <PopOutIcon />
            </button>
          )}
        </span>
      </div>
      {extra && shown === `x:${extra.id}` ? (
        extra.render()
      ) : shown === 'mod' ? (
        <LiveModPanel streamKey={streamKey} onChanged={chat.refresh} />
      ) : shown === 'feed' ? (
        <>
          <p className="shrink-0 px-4 py-2.5 text-xs text-text-muted">Click a moment to watch it. The stream keeps the last 2 minutes.</p>
          <ol className="min-h-0 flex-1 overflow-y-auto" data-testid="live-feed">
            {newestFirst.length === 0 && <li className="px-4 py-6 text-center text-xs text-text-muted">Kills, drops, deaths and level-ups show here as they happen.</li>}
            {newestFirst.map((m, i) => (
              <li key={`${m.kind}:${m.ms}:${m.label}`}>
                <button
                  type="button"
                  onClick={() => onMoment?.(m)}
                  className={`grid w-full grid-cols-[3.2rem_auto_1fr] items-start gap-3 border-b border-card-border/60 px-4 py-2.5 text-left transition-colors hover:bg-white/[0.03] ${i === 0 ? 'bg-gold/[0.05]' : ''}`}
                >
                  <span className="pt-0.5 font-mono text-[11px] tabular-nums text-text-muted">{agoLabel(m.ms, newestMs)}</span>
                  <span className="pt-1">
                    <Diamond kind={m.kind} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] text-foreground">{m.label}</span>
                    {m.kind === 'drop' && (m.rare || m.amount) ? <span className="block text-[11px] text-text-muted">{m.rare ? 'Rare' : `${Math.round((m.amount ?? 0) / 1000)}k`}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <ChatPane chat={chat} streamKey={streamKey} onReport={(l) => setReport({ kind: 'line', id: l.id, name: l.name, body: l.body })} />
      )}
      {report && <LiveReport streamKey={streamKey} target={report} onClose={() => setReport(null)} />}
      {!popout && clipCount != null && (
        <p className="flex shrink-0 items-center gap-2 border-t border-card-border px-4 py-2.5 text-xs text-text-muted" data-testid="live-clip-count">
          <Icon name="scissors" size={13} />
          {clipCount === 0 ? 'No clips cut from this stream yet' : clipCount === 1 ? '1 clip cut from this stream so far' : `${clipCount} clips cut from this stream so far`}
        </p>
      )}
    </aside>
  );
}

function TabButton({ on, onClick, children, testid }: { on: boolean; onClick: () => void; children: React.ReactNode; testid?: string }) {
  return (
    <button type="button" onClick={onClick} className={`${TAB} ${on ? 'font-semibold text-gold' : 'text-text-muted hover:text-foreground'}`} aria-pressed={on} data-testid={testid}>
      {children}
      {on && <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-gold" />}
    </button>
  );
}

function FlagIcon() {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} fill="currentColor" aria-hidden>
      <path d="M5 3h2v18H5zM8 4h10l-2.5 4L18 12H8z" />
    </svg>
  );
}

function PopOutIcon() {
  return (
    <svg viewBox="0 0 24 24" width={15} height={15} fill="currentColor" aria-hidden>
      <path d="M14 3h7v7h-2V6.4l-8.3 8.3-1.4-1.4L17.6 5H14zM5 5h6v2H7v10h10v-4h2v6H5z" />
    </svg>
  );
}

interface ChatHook {
  state: ChatState | null;
  unread: number;
  markRead: () => void;
  send: (msg: string) => Promise<string | null>;
  act: (body: Record<string, unknown>) => Promise<string | null>;
  /** Load the lines whole again (a setting or a ban changed from the Moderation tab). */
  refresh: () => void;
}

/** The stream's chat, polled every 3 s while the tab shows (new lines only after the first load). */
export function useStreamChat(streamKey: string): ChatHook {
  const [state, setState] = useState<ChatState | null>(null);
  const [unread, setUnread] = useState(0);
  const last = useRef(0);
  const reload = useRef(false);
  const poll = useCallback(async () => {
    const full = reload.current || !last.current;
    reload.current = false;
    const r = await clanFetch(`/api/live/${streamKey}/chat${full ? '' : `?after=${last.current}`}`, { cache: 'no-store' }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as ChatState | null) : null;
    if (!j) return;
    setState((cur) => {
      const lines = full || !cur ? j.lines : [...cur.lines, ...j.lines].slice(-200);
      return { ...j, lines };
    });
    if (j.lines.length) {
      if (!full) setUnread((u) => u + j.lines.length);
      last.current = j.lines[j.lines.length - 1].id;
    }
  }, [streamKey]);
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!document.hidden) await poll();
      if (!stop) t = setTimeout(loop, 3_000);
    };
    void loop();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [poll]);
  const act = useCallback(
    async (body: Record<string, unknown>) => {
      const r = await clanFetch(`/api/live/${streamKey}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
      if (!r) return 'Could not reach Anvil.';
      if (!r.ok) return ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not work.';
      // A removal changes lines already shown: load them whole.
      if (body.action !== 'send') reload.current = true;
      await poll();
      return null;
    },
    [streamKey, poll],
  );
  const send = useCallback((msg: string) => act({ action: 'send', msg }), [act]);
  const markRead = useCallback(() => setUnread(0), []);
  const refresh = useCallback(() => {
    reload.current = true;
    void poll();
  }, [poll]);
  return { state, unread, markRead, send, act, refresh };
}

function ChatPane({ chat, streamKey, onReport }: { chat: ChatHook; streamKey: string; onReport: (l: ChatLine) => void }) {
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const lines = chat.state?.lines ?? [];
  const me = lines.find((l) => l.mine)?.name ?? null;
  useEffect(() => {
    const el = list.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  const lock = chat.state?.lock ?? null;
  const rules = chatRules(chat.state);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msg.trim()) return;
    const error = await chat.send(msg);
    setErr(error);
    if (!error) setMsg('');
    // "!2" was a vote while a poll is open (or chat, with none): the card reads it again.
    if (voteOfLine(msg) != null) refreshPoll(streamKey);
  };
  const mod = async (body: Record<string, unknown>) => {
    setMenu(null);
    setErr(await chat.act(body));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="live-chat">
      <LivePollCard streamKey={streamKey} />
      <ol ref={list} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-3 text-[13px]">
        {lines.length === 0 && (
          <li className="py-6 text-center text-xs text-text-muted">{chat.state?.hidden ? 'The streamer keeps this chat for signed-in viewers.' : 'No one has said anything yet.'}</li>
        )}
        {lines.map((l) => (
          <li key={l.id} className="group relative leading-snug">
            {l.host ? (
              <ChatTag testid="live-chat-host">Host</ChatTag>
            ) : l.mod ? (
              <ChatTag testid="live-chat-mod">Mod</ChatTag>
            ) : null}
            {l.look.rankIcon && (
              // eslint-disable-next-line @next/next/no-img-element -- a wiki icon through our own proxy
              <img src={`${WIKI_ASSET_PREFIX}${l.look.rankIcon}`} alt={l.look.rankTitle ?? ''} title={l.look.rankTitle ?? undefined} width={13} height={13} className="mr-1 inline-block -translate-y-px align-middle [image-rendering:pixelated]" />
            )}
            {l.look.tier ? (
              <SupporterName name={l.name} tier={l.look.tier} style={l.look.style} star={false} plain className="font-semibold" />
            ) : (
              <span className="font-semibold" style={{ color: l.look.colour }}>
                {l.name}
              </span>
            )}
            {l.look.tier && <TierBadge tier={l.look.tier} />}
            <span className="text-text-muted">: </span>
            <span className={`break-words ${me && !l.mine && mentionsName(l.body, me) ? 'rounded bg-gold/10 px-0.5 text-foreground' : 'text-foreground/85'}`}>
              {splitMentions(l.body).map((p, i) =>
                p.mention ? (
                  <span key={i} className="font-semibold text-gold">
                    {p.text}
                  </span>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )}
            </span>
            {chat.state?.signedIn && (chat.state.moderator || l.mine || !l.host) && (
              <button
                type="button"
                onClick={() => setMenu(menu === l.id ? null : l.id)}
                className="absolute right-0 top-0 hidden h-5 rounded px-1 text-[11px] text-text-muted hover:text-gold group-hover:inline-block group-focus-within:inline-block focus:inline-block"
                aria-label="Options for this line"
              >
                Options
              </button>
            )}
            {menu === l.id && (
              <div role="menu" className="absolute right-0 top-5 z-10 w-40 rounded-lg border border-card-border bg-card-bg py-1 shadow-xl">
                {(chat.state?.moderator || l.mine) && <MenuItem onClick={() => mod({ action: 'delete', id: l.id })}>Remove line</MenuItem>}
                {!l.mine && !l.host && (
                  <MenuItem
                    onClick={() => {
                      setMenu(null);
                      onReport(l);
                    }}
                  >
                    Report to Anvil
                  </MenuItem>
                )}
                {chat.state?.moderator && !l.mine && l.userId != null && (
                  <>
                    <MenuItem onClick={() => mod({ action: 'timeout', userId: l.userId, minutes: '5m' })}>Time out 5 minutes</MenuItem>
                    <MenuItem onClick={() => mod({ action: 'timeout', userId: l.userId, minutes: '1h' })}>Time out an hour</MenuItem>
                    <MenuItem onClick={() => mod({ action: 'ban', userId: l.userId })} danger>
                      Ban from your chats
                    </MenuItem>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      <form onSubmit={submit} className="shrink-0 border-t border-card-border p-3">
        {rules && !lock && (
          <p className="mb-2 flex items-center gap-1.5 text-[11px] text-text-muted" data-testid="live-chat-rules">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-gold/70" />
            {rules}
          </p>
        )}
        <div className="flex items-center gap-2">
          {lock ? (
            <p className="min-w-0 flex-1 text-xs text-text-muted">{lock}</p>
          ) : (
            <Input value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={80} placeholder="Say something" aria-label="Chat message" data-testid="live-chat-input" />
          )}
          <PollStartButton streamKey={streamKey} />
        </div>
        {err && <p className="mt-1.5 text-xs text-accent-red">{err}</p>}
      </form>
    </div>
  );
}

/** The streamer's settings in one line above the box ("Slow mode, 10 s. Clan only."), or null when none are on. */
function chatRules(st: ChatState | null): string | null {
  if (!st) return null;
  const parts: string[] = [];
  if (st.slowS > 0) parts.push(`Slow mode, ${slowLabel(st.slowS)}`);
  if (st.mode === 'clan' || st.mode === 'off' || st.mode === 'signed_in') parts.push(st.mode === 'off' ? 'Chat is off for viewers' : `Chat: ${CHAT_MODE_LABELS[st.mode].toLowerCase()}`);
  if (!parts.length) return null;
  return `${parts.join('. ')}.${st.role ? ' You and your mods aren’t held to it.' : ''}`;
}

/** The small tag before a chat name: Host for the streamer, Mod for one of their mods. */
function ChatTag({ children, testid }: { children: React.ReactNode; testid: string }) {
  return (
    <span data-testid={testid} className="mr-1.5 inline-flex -translate-y-px items-center rounded border border-gold/45 bg-gold/10 px-1 py-px align-middle text-[9px] font-semibold uppercase leading-none tracking-[0.08em] text-gold">
      {children}
    </span>
  );
}

function MenuItem({ children, onClick, danger = false }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`block w-full px-3 py-1.5 text-left text-xs hover:bg-white/[0.05] ${danger ? 'text-accent-red' : 'text-foreground'}`}>
      {children}
    </button>
  );
}

/** A supporter's mark after their name: a hollow diamond, a filled one, a crown for a Patron. Never a star (the game's Captain wears one). */
export function TierBadge({ tier }: { tier: TierMark }) {
  return (
    <span title={TIER_MARK_LABELS[tier]} aria-label={TIER_MARK_LABELS[tier]} role="img" className="ml-1 inline-flex -translate-y-px align-middle text-gold">
      <svg viewBox="0 0 16 16" width={11} height={11} aria-hidden>
        {tier === 'supporter' ? (
          <path d="M8 1.5 14.5 8 8 14.5 1.5 8z" fill="none" stroke="currentColor" strokeWidth={1.8} />
        ) : tier === 'champion' ? (
          <path d="M8 1.5 14.5 8 8 14.5 1.5 8z" fill="currentColor" />
        ) : (
          <path d="M1.5 12.5 2.5 4l3.5 3.5L8 2.5l2 5L13.5 4l1 8.5z" fill="currentColor" />
        )}
      </svg>
    </span>
  );
}
