/** Crab Solver: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const crabSolver: HubxPlugin<Record<string, never>, undefined> = {
  id: 'crabSolver',
  label: 'Crab Solver',
  hubName: 'crab-solver',
  enableKey: 'crabsolverplugin',
  settings: () => ({}),
};
