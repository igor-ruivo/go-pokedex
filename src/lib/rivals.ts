import { ratingsOf, type Shields } from './battle-sim';
import { simulateTeams } from './battle-stage/duel';
import type { SimContext } from './pvp-sim/types';
import type { TeamSlotDescriptor } from './team-analysis';

/**
 * How a team does against the league's best ones: it fights them three against three, the AI on both sides, exactly as the Battle view
 * shows it when one of those battles is opened.
 */

type Team = ReadonlyArray<TeamSlotDescriptor>;

/** How many of the league's best teams it is put up against. */
export const RIVALS = 100;
/** How many it is shown of those it beats, and of those it loses to. */
const LISTED = 3;

export interface Rivalry {
	/** How many it fought, and how many of those it beat. */
	fought: number;
	won: number;
	/** Some of those it beats, from the clearest win on, and some of those that beat it, from the clearest loss on. */
	beats: Array<Bout>;
	losesTo: Array<Bout>;
}
/** One of those battles. */
export interface Bout {
	/** Who it was against, by their place in the list. */
	place: number;
	rating: number;
}

/** Some of those teams, the best ones first, but not three times nearly the same one. */
export const examplesOf = (places: ReadonlyArray<number>, rivals: ReadonlyArray<Team>): Array<number> => {
	const chosen: Array<number> = [];
	const inCommon = (a: number, b: number) =>
		rivals[a].filter(({ speciesId }) => rivals[b].some((other) => other.speciesId === speciesId)).length;
	for (const most of [0, 1, 3]) {
		for (const place of places) {
			if (chosen.length === LISTED) break;
			if (!chosen.includes(place) && chosen.every((other) => inCommon(place, other) <= most)) chosen.push(place);
		}
	}
	return chosen.sort((a, b) => a - b);
};

export const fightRivals = (ctx: SimContext, team: Team, rivals: ReadonlyArray<Team>, shields: Shields): Rivalry => {
	const ratings = rivals.map((rival) => ratingsOf(simulateTeams(ctx, [team, rival], shields))[0]);
	const placesOf = (is: (rating: number) => boolean) => ratings.flatMap((rating, place) => (is(rating) ? [place] : []));
	const [won, lost] = [placesOf((rating) => rating > 500), placesOf((rating) => rating < 500)];
	const bouts = (places: ReadonlyArray<number>) =>
		examplesOf(places, rivals)
			.map((place): Bout => ({ place, rating: ratings[place] }))
			.sort((a, b) => Math.abs(b.rating - 500) - Math.abs(a.rating - 500));
	return {
		fought: rivals.length,
		won: won.length,
		beats: bouts(won),
		losesTo: bouts(lost),
	};
};
