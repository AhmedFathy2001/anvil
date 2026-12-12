import { idParam } from '@/lib/routeIds';
import OldTabRedirect from '../OldTabRedirect';

/** Settings is one page now (../page.tsx): this old tab address opens its section. */
export default async function OldSettingsTab({ params }: { params: Promise<{ eventId: string }> }) {
  return <OldTabRedirect eventId={idParam((await params).eventId)} section="tab-signups" />;
}
