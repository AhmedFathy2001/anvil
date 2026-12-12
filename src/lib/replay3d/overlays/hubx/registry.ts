/**
 * The plugins redrawn from their behaviour (each its own module here). Their order is the Plugins
 * menu's, and the order their panels are offered for placing (ties in priority keep it).
 */
import { chatFade } from './chatFade';
import { coxAdditions } from './coxAdditions';
import { coxQol } from './coxQol';
import { crabSolver } from './crabSolver';
import { prayerMarkers } from './prayerMarkers';
import { spellReminder } from './spellReminder';
import { toaQol } from './toaQol';
import { tobQol } from './tobQol';
import type { HubxPlugin } from './types';
import { unpottedReminder } from './unpottedReminder';
import { vengeanceHelper } from './vengeanceHelper';
import { vitalBars } from './vitalBars';
import { xpDrops } from './xpDrops';
import { xpGlobes } from './xpGlobes';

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
  coxQol,
  coxAdditions,
  crabSolver,
  tobQol,
  toaQol,
];
