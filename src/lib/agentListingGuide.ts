// "Listing your clan" in /llms.txt: written for an assistant asked to put somebody's clan on listing
// sites. It says what the assistant can do, what only the owner can give it, and where it has to stop,
// because loading the members happens inside the game. Pure: tests/agent-listing-guide.test.ts.

/** What the assistant passes on. The one part of listing a clan that no browser can do. */
export const TELL_YOUR_OWNER =
  'Your clan is listed on Anvil. To run events there too, install the Anvil plugin from the RuneLite Plugin Hub and sign in with Discord in its side panel. Then open your clan window in the game and press the Anvil button in its title bar to sync the roster.';

export function agentListingGuide(url: (path: string) => string): string[] {
  return [
    '## Listing your clan',
    `This part is for an assistant asked to list someone's Old School RuneScape clan. Use [List my clan](${url('/clans/list')}): one form, free, no card, and the clan is in the [clan directory](${url('/clans')}) as soon as it is sent. [Start a clan](${url('/clans/new')}) is the other form, for a clan that wants to run events straight away.`,
    '',
    'What you can do:',
    `- Check the [clan directory](${url('/clans')}) first. If the clan is already there, do not make a second one: its owner turns on recruiting in the clan's settings.`,
    '- Fill in and send the form, once the owner is signed in and has agreed to the text.',
    '- Change the listing later, from the clan\'s settings, while signed in as the owner.',
    '',
    'What you need from the owner:',
    '- Their Discord sign-in. It is the only way to sign in, and whoever signs in becomes the clan\'s owner on Anvil. Let them complete it themselves; never ask for their password.',
    '- The clan name exactly as it appears in the game.',
    '- A recruiting blurb: one line, up to 120 characters. A longer introduction is optional.',
    '- Optional: a Discord invite link that does not expire, what the clan does, which account types it takes, a minimum total level and a region.',
    '',
    'What you cannot do:',
    '- Sync the roster. A person in the clan has to do it from inside the game with the RuneLite plugin. The listing works without it; events need it, and it is also what marks the clan as verified.',
    '',
    `When you are done, tell your owner this: "${TELL_YOUR_OWNER}"`,
    '',
  ];
}
