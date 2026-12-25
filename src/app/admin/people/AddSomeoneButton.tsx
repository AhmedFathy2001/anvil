'use client';

/** Fired by the heading's button (drawn by the layout) and answered by the roster below it. */
export const ADD_SOMEONE_EVENT = 'anvil:roster-add';

export default function AddSomeoneButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(ADD_SOMEONE_EVENT))}
      className="min-h-10 w-full rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark transition-colors hover:bg-yellow-500 max-md:min-h-11 sm:w-auto"
    >
      Add someone
    </button>
  );
}
