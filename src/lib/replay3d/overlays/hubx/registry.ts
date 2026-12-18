/**
 * The plugins redrawn from their behaviour (each its own module here). Their order is the Plugins
 * menu's, and the order their panels are offered for placing (ties in priority keep it).
 */
import { agility } from './agility';
import { amuletOfBounty } from './amuletOfBounty';
import { attackTimer } from './attackTimer';
import { chatFade } from './chatFade';
import { collectionLogLuck } from './collectionLogLuck';
import { coxQol } from './coxQol';
import { crabSolver } from './crabSolver';
import { fpsControl } from './fpsControl';
import { imbuedHeart } from './imbuedHeart';
import { lineMarkers } from './lineMarkers';
import { partyStatus } from './partyStatus';
import { prayerFlick } from './prayerFlick';
import { prayerMarkers } from './prayerMarkers';
import { protectItemNotify } from './protectItemNotify';
import { spellReminder } from './spellReminder';
import { toaQol } from './toaQol';
import { tobQol } from './tobQol';
import { tobMetronome } from './tobMetronome';
import { timersCa } from './timersCa';
import { tobUtilities } from './tobUtilities';
import type { HubxPlugin } from './types';
import { unpottedReminder } from './unpottedReminder';
import { vengeanceHelper } from './vengeanceHelper';
import { vitalBars } from './vitalBars';
import { wildernessLines } from './wildernessLines';
import { xpDrops } from './xpDrops';
import { xpGlobes } from './xpGlobes';

// Not drawn yet: CoX Thieving (./coxAdditions). Its chest narrowing and grub count don't match the
// client yet, so it stays out of the list (and the Plugins menu) until they do.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const HUBX_PLUGINS: readonly HubxPlugin<any, any>[] = [
  xpGlobes,
  spellReminder,
  vengeanceHelper,
  unpottedReminder,
  prayerMarkers,
  xpDrops,
  chatFade,
  vitalBars,
  partyStatus,
  coxQol,
  crabSolver,
  tobQol,
  tobUtilities,
  tobMetronome,
  toaQol,
  prayerFlick,
  fpsControl,
  wildernessLines,
  lineMarkers,
  amuletOfBounty,
  protectItemNotify,
  imbuedHeart,
  attackTimer,
  timersCa,
  agility,
  collectionLogLuck,
];
