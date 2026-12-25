import ClanLink from '@/components/ClanLink';
import type { JoinLine, RowTag, RowTodo } from '@/lib/eventJoin';

/** What waits on the viewer in one event, each with its one button. Sits along the bottom of the row. */
export function RowTodos({ todos, name }: { todos: RowTodo[]; name: string }) {
  if (todos.length === 0) return null;
  return (
    <ul className="relative z-10 mt-1 w-full border-t border-card-border/70">
      {todos.map((t) => (
        <li key={t.kind} className="flex items-center justify-between gap-3 pt-2.5">
          <span className="min-w-0 text-[13px] font-semibold leading-snug">{t.text}</span>
          <ClanLink
            href={t.href}
            aria-label={`${t.action}: ${name}`}
            className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-gold px-4 text-[13px] font-bold text-brown-dark outline-none transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-light focus-visible:ring-offset-2 focus-visible:ring-offset-card-bg sm:min-h-9"
          >
            {t.action}
          </ClanLink>
        </li>
      ))}
    </ul>
  );
}

/** "You can join", or why not. */
export function RowJoinLine({ join, className = '' }: { join: JoinLine | null | undefined; className?: string }) {
  if (!join) return null;
  return <p className={`${join.open ? 'font-semibold text-gold-light' : 'text-text-muted'} ${className}`}>{join.text}</p>;
}

/** Captain, Guest: the viewer's own part in this row. */
export function RowTags({ tags }: { tags: RowTag[] | undefined }) {
  return tags?.map((t) => (
    <span key={t} className="rounded-full border border-accent-green/40 px-2 py-px text-xs font-bold text-accent-green-light">
      <span className="sr-only">You: </span>
      {t}
    </span>
  ));
}
