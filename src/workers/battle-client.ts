import { type Remote, wrap } from 'comlink';

import type { TeamLeague } from '../DTOs/ITeamBuilder';
import type { ArenaInit, BattleJob, BattleJobs, Sides } from '../lib/battle-jobs';
import type { Shields } from '../lib/battle-sim';
import type { BattleApi } from './battle.worker';

let proxy: Remote<BattleApi> | undefined;
/** Fails when the worker does: nothing asked of it would ever come back. */
let broken: Promise<never> | undefined;
/** What the arena was opened with: that is a good deal to send, and the same for every battle. */
let opened: { key: string; done: Promise<void> } | undefined;

/** Gets everything ready for the first battle. `key` stands for what `init` makes. */
export const openArena = (key: string, init: () => ArenaInit): Promise<void> => {
	if (!proxy) {
		const worker = new Worker(new URL('./battle.worker.ts', import.meta.url), { type: 'module', name: 'battle-sim' });
		broken = new Promise((_resolve, reject) => {
			worker.addEventListener('error', () => reject(new Error('The battle worker failed')));
		});
		broken.catch(() => undefined);
		proxy = wrap<BattleApi>(worker);
	}
	if (opened?.key !== key) opened = { key, done: Promise.race([proxy.open(init()), broken!]) };
	return opened.done;
};

/** The battles are fought one after the other, so one that nobody waits for anymore can be left out. */
let line: Promise<unknown> = Promise.resolve();

export const fightAway = <K extends BattleJob>(
	job: K,
	rules: { league: TeamLeague; cpCap: number },
	sides: Sides,
	shields: Shields,
	signal: AbortSignal
): Promise<ReturnType<BattleJobs[K]>> => {
	const turn = line.then(async () => {
		signal.throwIfAborted();
		return (await Promise.race([proxy!.fight(job, rules, sides, shields), broken!])) as ReturnType<BattleJobs[K]>;
	});
	line = turn.catch(() => undefined);
	return turn;
};
