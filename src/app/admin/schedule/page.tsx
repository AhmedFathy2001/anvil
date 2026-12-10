import ScheduleClient from './ScheduleClient';
import EventsTabs from '../events/EventsTabs';

export const dynamic = 'force-dynamic';

export default function AdminSchedulePage() {
  return (
    <>
      <EventsTabs />
      <ScheduleClient />
    </>
  );
}
