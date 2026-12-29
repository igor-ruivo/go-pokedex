import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import { type Shields, simulateBattle } from './battle-sim';
import { createSimContext } from './pvp-sim/context';
import type { EvaluatorInit } from './pvp-sim/team-eval';
import { MAX_MOVES } from './team-analysis';

/**
 * Who a Pokémon does well and badly against in a league: it fights everyone the league ranks, both with their best IVs and one shield
 * each, exactly as the Battle view does when one of them is opened. Which of those battles are worth showing is decided like in PvPoke:
 * a win or a loss counts for more the better, and the more common, the opponent is.
 */

/** As in PvPoke's own matchups. */
export const COUNTER_SHIELDS: Shields = [1, 1];

export interface Matchup {
	opponent: string;
	/** PvPoke's battle rating, 0 to 1000: above 500 is a win. */
	rating: number;
}
export interface Matchups {
	/** The key wins, the clearest first. */
	wins: Array<Matchup>;
	/** The key losses, the worst first. */
	losses: Array<Matchup>;
}

const LISTED = 5;
/** What someone of the meta counts for while the data doesn't say how common each one is: about what they do in PvPoke's own weights. */
const META_WEIGHT = 8;

/** How much of an opponent each ranked Pokémon is: by its score as a lead, times how common it is. */
const weigher = (builder: TeamBuilderData, league: string, ranking: EvaluatorInit['ranking']) => {
	const best = Math.max(...ranking.map((r) => r.lead ?? r.score));
	const weights = builder.weights?.[league];
	const meta = new Set(builder.meta[league]);
	return ({ speciesId, score, lead = score }: EvaluatorInit['ranking'][number]) =>
		Math.max(lead / best - 0.1, 0) ** 1.65 *
		(weights ? (weights[speciesId] ?? 1) : meta.has(speciesId) ? META_WEIGHT : 1);
};

/** A league to fight in, from what a worker is sent of it. */
export const contextOf = ({ league, cpCap, builder, species }: EvaluatorInit) => {
	const infos = new Map(species.map((s) => [s.speciesId, s]));
	return createSimContext(league, builder, (id) => infos.get(id), cpCap);
};

export const findMatchups = (init: EvaluatorInit, speciesId: string): Matchups => {
	const { league, builder, ranking } = init;
	const ctx = contextOf(init);
	const fighter = (entry: (typeof ranking)[number]) => ({
		speciesId: entry.speciesId,
		moveset: entry.moveset.slice(0, MAX_MOVES),
	});
	const own = ranking.find((r) => r.speciesId === speciesId);
	if (!own) return { wins: [], losses: [] };

	const weightOf = weigher(builder, league, ranking);
	const wins: Array<Matchup & { counts: number }> = [];
	const losses: typeof wins = [];
	for (const entry of ranking) {
		if (entry === own) continue;
		const { ratings, shields } = simulateBattle(ctx, [fighter(own), fighter(entry)], COUNTER_SHIELDS);
		const [rating] = ratings;
		if (rating === 500) continue;
		const winner = rating > 500 ? 0 : 1;
		// a win is worth more with a shield left, and with the other's spent
		const margin = ratings[winner] + 100 * (shields[winner] + COUNTER_SHIELDS[1 - winner] - shields[1 - winner]);
		const matchup = { opponent: entry.speciesId, rating };
		// beyond a clear win, how clear it is hardly matters; of a loss it does
		if (winner === 0)
			wins.push({ ...matchup, counts: (margin > 700 ? 700 + Math.sqrt(margin - 700) : margin) * weightOf(entry) });
		else losses.push({ ...matchup, counts: margin * 4 ** weightOf(entry) });
	}
	const key = (list: typeof wins, order: 1 | -1) =>
		list
			.sort((a, b) => b.counts - a.counts)
			.slice(0, LISTED)
			.map(({ opponent, rating }): Matchup => ({ opponent, rating }))
			.sort((a, b) => order * (a.rating - b.rating));
	return { wins: key(wins, -1), losses: key(losses, 1) };
};
