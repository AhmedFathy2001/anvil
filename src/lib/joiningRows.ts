import type { ClanReportView } from '@/lib/characterReports';
import type { ClaimRequest } from '@/lib/claimRequests';
import type { TrialView } from '@/lib/clanTrialsDb';
import type { PendingRequest } from '@/lib/guestAdmission';
import type { LeftInGame } from '@/lib/guestRulesDb';
import type { GettingIn, JoiningNote } from '@/lib/joining';
import type { StaffRecruitRow } from '@/lib/recruit';

// The one list on Joining (app/admin/people/joining): seven kinds of waiting, each still answered by
// its own route, drawn as the same row and the same panel. Types only, so the client can import it.

export type JoinGroup = 'join' | 'trial' | 'in' | 'link' | 'left' | 'guest';

export interface PendingMember {
  id: number;
  rsn: string;
  verifiedAt: string | null;
  verificationMethod: string | null;
  claimedAt: string | null;
  notes: string | null;
  /** Already raised with Anvil (lib/characterReports). */
  reported: boolean;
  /** The newest report THIS clan sent about it, with where it stands. */
  report: ClanReportView | null;
  user: { displayName: string | null; discordUsername: string | null; avatarUrl: string | null } | null;
}

interface Base {
  key: string;
  group: JoinGroup;
  name: string;
  /** What this is, in a few words, under the name. */
  line: string;
  /** Since when they wait (ISO). */
  at: string | null;
  /** Waiting on somebody else: a trial still being chosen, an invite already sent. */
  theirs: boolean;
}

export type JoinRow = Base &
  (
    | { kind: 'ask'; accountId: number | null; ask: StaffRecruitRow; note: JoiningNote | null }
    | { kind: 'trial'; accountId: number; trial: TrialView; closes: string | null; note: JoiningNote | null }
    | { kind: 'in'; accountId: number; getIn: GettingIn; invited: boolean; note: JoiningNote | null }
    | { kind: 'claim'; claim: ClaimRequest & { forwarded: boolean; report: ClanReportView | null } }
    | { kind: 'review'; member: PendingMember }
    | { kind: 'left'; left: LeftInGame }
    | { kind: 'guest'; guest: PendingRequest }
  );
