import SectionHeader from '@/components/SectionHeader';
import { verifyUser } from '@/lib/auth';
import { redirectFor, type AdminAccess } from '@/lib/adminAccess';
import { requireClan } from '@/lib/clanContext';
import { isCreatorSpace } from '@/lib/creatorSpaces';

/**
 * The heading and tabs of Settings: everything a clan sets once and rarely touches, as ONE place.
 *
 * It was a five-tab "Clan settings" hub, with Discord, Guides and Plan and billing as their own
 * entries beside it in the menu, so the same kind of job lived in four places. Now the menu has one
 * "Settings" line (lib/staffNav) and every settings page renders this header, so each one reaches the
 * rest. The pages keep their own addresses (bookmarked, linked from guides and the settings search).
 *
 * A tab shows only to whoever the admin gate lets open it (lib/adminAccess redirectFor), the same
 * rule the pages enforce: no tab that bounces you.
 */
export default async function ClanSettingsHeader() {
  const [session, clan] = await Promise.all([verifyUser(), requireClan()]);
  const access: AdminAccess | null = session
    ? {
        role: session.role,
        canEditTiles: session.canEditTiles,
        editorScope: session.editorScope,
        canEditGuides: session.canEditGuides,
        canCreateEvents: session.canCreateEvents,
        treasurerScope: session.treasurerScope,
        settingsScope: session.settingsScope,
      }
    : null;
  const can = (href: string) => redirectFor(href, access) === null;

  // A creator space: its own settings page and Discord, nothing about an in-game clan.
  if (isCreatorSpace(clan)) {
    return (
      <SectionHeader
        pages={[
          { href: '/admin/space', title: 'Space settings', tab: 'Space', blurb: 'Your space’s name, channels and look.', show: can('/admin/space') },
          { href: '/admin/integrations', title: 'Discord', blurb: 'Optional: let the bot post your events and results.', show: can('/admin/integrations') },
          { href: '/admin/guides', title: 'Guides', blurb: 'Guides on your page and in your Discord.', show: can('/admin/guides') },
        ]}
      />
    );
  }

  return (
    <SectionHeader
      pages={[
        { href: '/admin/clan', exact: true, title: 'Clan profile', tab: 'Profile', blurb: 'How the clan looks to everyone else.', show: can('/admin/features') },
        {
          href: '/admin/features',
          title: 'Features',
          blurb: 'Switch on only what your clan uses. Anything switched off is hidden for everyone, staff and members alike. Nothing is deleted, so switching it back on brings it all back.',
          show: can('/admin/features'),
        },
        {
          href: '/admin/rules',
          title: 'Rules & scoring',
          blurb: 'Clan-wide rules every event uses. Each event can still change its own on its Settings page.',
          show: can('/admin/rules'),
        },
        {
          href: '/admin/integrations',
          title: 'Discord',
          blurb: 'Let the bot set up your channels, then tell your members.',
          show: can('/admin/integrations'),
        },
        {
          href: '/admin/guides',
          title: 'Guides',
          blurb: 'In-game guides on your site and in your Discord. Start from the Anvil library or write your own.',
          show: can('/admin/guides'),
        },
        {
          href: '/admin/clan/boosts',
          title: 'Boosts',
          blurb: 'What your members’ boosts unlock: the clan’s level, its recruiting line and its monthly post in the Anvil Discord. Looks only.',
          show: can('/admin/features'),
        },
        { href: '/admin/plan', title: 'Plan and billing', tab: 'Plan', blurb: 'Anvil is a free, indie project. Bigger clans keep it running for everyone else.', show: can('/admin/plan') },
        { href: '/admin/clan/audit', title: 'Activity log', blurb: 'Who joined, left, changed what, and when.', show: can('/admin/clan/audit') },
      ]}
    />
  );
}
