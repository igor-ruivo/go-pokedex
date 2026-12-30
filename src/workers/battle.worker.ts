/**
 * Where the battles of the Battle view are fought (see `lib/battle-jobs`): not on the page, which would stand still meanwhile, nor in the
 * team simulator's worker, whose jobs can take seconds.
 */
import { expose } from 'comlink';

import { type ArenaInit, openArena } from '../lib/battle-jobs';

let arena: ReturnType<typeof openArena> | undefined;

const api = {
	open(init: ArenaInit): void {
		arena = openArena(init);
	},
	fight(...battle: Parameters<ReturnType<typeof openArena>>): unknown {
		if (!arena) throw new Error('A battle asked for before the arena is open');
		return arena(...battle);
	},
};

export type BattleApi = typeof api;
expose(api);
