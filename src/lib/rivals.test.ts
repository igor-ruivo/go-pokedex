import { describe, expect, it, vi } from 'vitest';

import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import { ratingsOf, winnerOf } from './battle-sim';
import { simulateTeams } from './battle-stage/duel';
import { LEAGUE_CP } from './league-caps';
import golden from './pvp-sim/__fixtures__/golden.json';
import { createSimContext, type SpeciesInfo } from './pvp-sim/context';
import type { RankedEntry } from './pvp-sim/team-eval';
import { examplesOf, fightRivals } from './rivals';

// whole battles of teams, in which the AI simulates a lot to decide what to do
vi.setConfig({ testTimeout: 120_000 });

const { species, ranking } = golden.leagues.great as unknown as {
	species: Array<SpeciesInfo>;
	ranking: Array<RankedEntry>;
};
const byId = new Map(species.map((s) => [s.speciesId, s]));
const ctx = createSimContext(
	'great',
	{
		...golden.builder,
		simulator: { verified: true, changedSources: [], unknownMechanics: [] },
	} as unknown as TeamBuilderData,
	(id) => byId.get(id),
	LEAGUE_CP.great
);
const slot = (i: number) => {
	const { speciesId, moveset } = ranking[i % ranking.length];
	return { speciesId, moveset: moveset.filter((m) => m !== 'none') };
};
const team = (i: number) => [slot(i), slot(i + 5), slot(i + 11)];

describe('fightRivals', () => {
	const own = team(2);
	const rivals = Array.from({ length: 12 }, (_, i) => team(i * 3 + 1));
	const rivalry = fightRivals(ctx, own, rivals, [1, 1]);

	it('tells of the battles as the Battle view shows them', () => {
		const winners = rivals.map((rival) => winnerOf(simulateTeams(ctx, [own, rival], [1, 1])));
		expect(rivalry.fought).toBe(rivals.length);
		expect(rivalry.won).toBe(winners.filter((winner) => winner === 0).length);
		for (const { place } of rivalry.beats) expect(winners[place]).toBe(0);
		for (const { place } of rivalry.losesTo) expect(winners[place]).toBe(1);
		expect(rivalry.beats.length).toBe(Math.min(3, rivalry.won));
	});

	it('rates a win above 500 and a loss below, the clearest ones first', () => {
		const { beats, losesTo } = rivalry;
		expect(beats.map(({ rating }) => rating)).toEqual(beats.map(({ rating }) => rating).sort((a, b) => b - a));
		expect(losesTo.map(({ rating }) => rating)).toEqual(losesTo.map(({ rating }) => rating).sort((a, b) => a - b));
		for (const rival of rivals) {
			const [log, turned] = [simulateTeams(ctx, [own, rival], [1, 1]), simulateTeams(ctx, [rival, own], [1, 1])];
			for (const one of [log, turned]) {
				const winner = winnerOf(one);
				for (const [side, rating] of ratingsOf(one).entries()) {
					expect(Math.sign(rating - 500)).toBe(winner === null ? 0 : winner === side ? 1 : -1);
					expect(rating).toBeGreaterThanOrEqual(0);
					expect(rating).toBeLessThanOrEqual(1000);
				}
			}
		}
	});
});

describe('examplesOf', () => {
	const of = (...ids: Array<string>) => ids.map((speciesId) => ({ speciesId, moveset: [] }));
	const rivals = [of('a', 'b', 'c'), of('a', 'b', 'd'), of('d', 'e', 'f'), of('a', 'e', 'g'), of('x', 'y', 'z')];

	it('takes the best ones that are not nearly the same', () => {
		expect(examplesOf([0, 1, 2, 3, 4], rivals)).toEqual([0, 2, 4]);
	});
	it('takes similar ones before showing fewer', () => {
		expect(examplesOf([0, 1, 3], rivals)).toEqual([0, 1, 3]);
		expect(examplesOf([1], rivals)).toEqual([1]);
		expect(examplesOf([], rivals)).toEqual([]);
	});
});
