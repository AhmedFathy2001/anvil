/**
 * Markers a game message carries that the client's chat scripts read and never draw.
 *
 * A combat achievement line arrives as "CA_ID:594|Congratulations, you've completed an easy combat
 * task: @ach_comp@Elemental Company</col> (1 point)." The chat box drops the "CA_ID:594|" (the id only
 * makes the line open the task when clicked) and draws the task's name in green: the script puts the
 * colour in for "@ach_comp@" (darker on the parchment box than on the transparent one). Other features
 * tag their lines the same way ("<NAME>_ID:<number>|" before the text), so any such marker is dropped.
 *
 * Only tag and colour parsing lives here, so the chat box's other rules (chatbox.ts) stay apart.
 */

/** "CA_ID:594|" and its like at the start of a message. */
const ID_MARKER = /^[A-Z][A-Z0-9_]{0,31}_ID:\d{1,9}\|/;

/** The task name in a combat achievement line, when nothing marks its colour (older lines). */
const CA_TASK = /^(Congratulations, you've completed an? \w+ combat task: )(?!<col=|@)(.+?)( \(\d+ points?\)\.?)$/;

/** The task name's colour: on the parchment (opaque) chat box and on the transparent one. */
export const CA_TASK_COLOUR = { opaque: 0x06600c, transparent: 0x0dc10d } as const;

const hex = (c: number) => c.toString(16).padStart(6, '0');

/** A game message as the chat box draws it: hidden markers gone, a combat task's name in its colour. */
export function gameMessageText(text: string, transparent = false): string {
  const m = ID_MARKER.exec(text);
  if (!m) return text;
  const rest = text.slice(m[0].length);
  if (!m[0].startsWith('CA_ID:')) return rest;
  const c = `<col=${hex(transparent ? CA_TASK_COLOUR.transparent : CA_TASK_COLOUR.opaque)}>`;
  if (rest.includes('@ach_comp@')) return rest.replaceAll('@ach_comp@', c);
  const t = CA_TASK.exec(rest);
  return t ? `${t[1]}${c}${t[2]}</col>${t[3]}` : rest;
}
