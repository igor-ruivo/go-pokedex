import type { TeamBuilderData, TeamLeague } from '../DTOs/ITeamBuilder';
import { recordBattle, shieldMatrix, type Shields, simulateBattle, type TeamSlots } from './battle-sim';
import { simulateTeams } from './battle-stage/duel';
import { createSimContext, type SpeciesInfo } from './pvp-sim/context';
import type { SimContext } from './pvp-sim/types';

/**
 * Everything the Battle view has simulated for it: whole battles, dozens of matchups each. On a phone that is long enough to hold up
 * the page, so they are fought in a worker (src/workers/battle.worker.ts).
 */

export type Sides = readonly [TeamSlots, TeamSlots];

export const BATTLE_JOBS = {
	/** Two teams, move by move. */
	teams: (ctx: SimContext, sides: Sides, shields: Shields) => simulateTeams(ctx, sides, shields),
	/** How each Pokémon of a team does against each one of the other. */
	matchups: (ctx: SimContext, [mine, theirs]: Sides, shields: Shields) =>
		mine.map((a) => theirs.map((b) => simulateBattle(ctx, [a, b], shields))),
	/** One Pokémon against another, move by move. */
	single: (ctx: SimContext, [[a], [b]]: Sides, shields: Shields) => recordBattle(ctx, [a, b], shields),
	/** The same two, under every number of shields. */
	scenarios: (ctx: SimContext, [[a], [b]]: Sides) => shieldMatrix(ctx, [a, b]),
};
export type BattleJobs = typeof BATTLE_JOBS;
export type BattleJob = keyof BattleJobs;

/** What it takes to fight in any league, away from the page. */
export interface ArenaInit {
	builder: TeamBuilderData;
	species: ReadonlyArray<SpeciesInfo>;
}

export const openArena = ({ builder, species }: ArenaInit) => {
	const infos = new Map(species.map((s) => [s.speciesId, s]));
	return <K extends BattleJob>(
		job: K,
		{ league, cpCap }: { league: TeamLeague; cpCap: number },
		sides: Sides,
		shields: Shields
	) =>
		BATTLE_JOBS[job](
			createSimContext(league, builder, (id) => infos.get(id), cpCap),
			sides,
			shields
		) as ReturnType<BattleJobs[K]>;
};
