/**
 * Off-main-thread home for the team simulator: rating one team means running
 * a thousand-odd 1v1 battles (see `lib/pvp-sim`), far too much for the main
 * thread. The evaluator for a league is built once (`init`) and kept here, so
 * every later `evaluate` only ships the tiny team description across.
 */
import { expose } from 'comlink';

import type { Shields } from '../lib/battle-sim';
import { contextOf, findMatchups, type Matchups } from '../lib/counters';
import type {
	AlternativePick,
	EvaluatorInit,
	TeamCompletion,
	TeamEvaluation,
	TeamSlot,
} from '../lib/pvp-sim/team-eval';
import { TeamEvaluator } from '../lib/pvp-sim/team-eval';
import type { SimContext } from '../lib/pvp-sim/types';
import { fightRivals, type Rivalry } from '../lib/rivals';
import type { TeamSlotDescriptor } from '../lib/team-analysis';

let evaluator: TeamEvaluator | undefined;
let ctx: SimContext | undefined;
let currentKey = '';

const requireEvaluator = (): TeamEvaluator => {
	if (!evaluator) throw new Error('Team evaluator used before init');
	return evaluator;
};

const api = {
	/** Builds the evaluator for a league. A repeat call with the same `key` is a no-op. */
	init(key: string, init: EvaluatorInit): void {
		if (key === currentKey && evaluator) return;
		evaluator = new TeamEvaluator(init);
		ctx = contextOf(init);
		currentKey = key;
	},
	evaluate(team: Array<TeamSlot>): TeamEvaluation {
		return requireEvaluator().evaluate(team);
	},
	/** The ways to finish a team of one or two Pokémon with the league's best, each with its threat score. */
	complete(fixed: Array<TeamSlot>): Array<TeamCompletion> {
		return requireEvaluator().rankCompletions(fixed);
	},
	/** Every single-slot swap with the threat score it would give — callers choose which to surface. */
	swaps(team: Array<TeamSlot>): Array<AlternativePick> {
		return requireEvaluator().swaps(team);
	},
	/** How a team does against others, three against three. */
	rivals(
		team: ReadonlyArray<TeamSlotDescriptor>,
		rivals: ReadonlyArray<ReadonlyArray<TeamSlotDescriptor>>,
		shields: Shields
	): Rivalry {
		if (!ctx) throw new Error('Rivals asked for before init');
		return fightRivals(ctx, team, rivals, shields);
	},
	/** Who a Pokémon beats in a league and who beats it. On its own: it doesn't matter which league the evaluator is for. */
	matchups(init: EvaluatorInit, speciesId: string): Matchups {
		return findMatchups(init, speciesId);
	},
};

export type TeamApi = typeof api;
expose(api);
