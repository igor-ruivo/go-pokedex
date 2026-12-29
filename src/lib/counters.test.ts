import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import { decodeFighter, decodeShields, encodeShields } from './battle-link';
import { shieldMatrix, simulateBattle } from './battle-sim';
import { COUNTER_SHIELDS, findMatchups } from './counters';
import { LEAGUE_CP } from './league-caps';
import golden from './pvp-sim/__fixtures__/golden.json';
import { createSimContext, type SpeciesInfo } from './pvp-sim/context';
import type { RankedEntry } from './pvp-sim/team-eval';

const { species, ranking } = golden.leagues.great as unknown as {
	species: Array<SpeciesInfo>;
	ranking: Array<RankedEntry>;
};
const builder = {
	...golden.builder,
	simulator: { verified: true, changedSources: [], unknownMechanics: [] },
} as unknown as TeamBuilderData;
const byId = new Map(species.map((s) => [s.speciesId, s]));
const ctx = createSimContext('great', builder, (id) => byId.get(id), LEAGUE_CP.great);
const init = { league: 'great', cpCap: LEAGUE_CP.great, builder, species, ranking };
const matchupsOf = (id: string, weights?: Record<string, number>) =>
	findMatchups({ ...init, builder: weights ? { ...builder, weights: { great: weights } } : builder }, id);

describe('the counters of a Pokémon', () => {
	it('have the score of the battle they open', () => {
		const data = {
			gamemaster: Object.fromEntries(byId),
			rankList: Object.fromEntries(ranking.map((r) => [r.speciesId, r])),
			builder,
		} as unknown as Parameters<typeof decodeFighter>[1];
		const [one, two] = decodeShields(encodeShields(COUNTER_SHIELDS));
		for (const { speciesId } of ranking) {
			const { wins, losses } = matchupsOf(speciesId);
			for (const { opponent, rating } of [...wins, ...losses]) {
				// what the Battle view reads from the link
				const pair = [decodeFighter(speciesId, data)!, decodeFighter(opponent, data)!] as const;
				expect(shieldMatrix(ctx, pair)[one][two].ratings[0], `${speciesId} v ${opponent}`).toBe(rating);
			}
		}
	});

	it('are its key wins, the clearest first, and its key losses, the worst first', () => {
		for (const { speciesId } of ranking) {
			const { wins, losses } = matchupsOf(speciesId);
			const [won, lost] = [wins, losses].map((list) => list.map((m) => m.rating));
			expect(won).toEqual([...won].sort((a, b) => b - a));
			expect(lost).toEqual([...lost].sort((a, b) => a - b));
			expect(won.every((r) => r > 500) && lost.every((r) => r < 500)).toBe(true);
			expect(Math.max(won.length, lost.length)).toBe(5);
			expect([...wins, ...losses].some((m) => m.opponent === speciesId)).toBe(false);
		}
	});

	it('prefer the opponents one meets the most', () => {
		const seen = matchupsOf('melmetal');
		const beaten = ranking
			.map((r) => r.speciesId)
			.filter((id) => id !== 'melmetal' && !seen.wins.some((m) => m.opponent === id))
			.find((id) => findRating('melmetal', id) > 500)!;
		expect(matchupsOf('melmetal', { [beaten]: 40 }).wins.map((m) => m.opponent)).toContain(beaten);
	});

	it('leave out the opponents that count for nothing', () => {
		const [first] = matchupsOf('melmetal', {}).wins;
		expect(matchupsOf('melmetal', { [first.opponent]: 0 }).wins.map((m) => m.opponent)).not.toContain(first.opponent);
	});

	it('are nobody for one the league doesn’t rank', () => {
		expect(matchupsOf('missingno')).toEqual({ wins: [], losses: [] });
	});
});

const findRating = (a: string, b: string) => {
	const [one, two] = [a, b].map((id) => ({ speciesId: id, moveset: ranking.find((r) => r.speciesId === id)!.moveset }));
	return simulateBattle(
		ctx,
		[one, two].map((s) => ({ ...s, moveset: s.moveset.filter((m) => m !== 'none') })) as unknown as Parameters<
			typeof simulateBattle
		>[1],
		COUNTER_SHIELDS
	).ratings[0];
};

describe('against the scores PvPoke publishes', () => {
	/** Its ranking's movesets, and its own IVs: a spread below the best one, which is what its scores are for. */
	const fighters: Record<string, { moves: string; build: [level: number, atk: number, def: number, hp: number] }> = {
		altaria: { moves: 'DRAGON_BREATH MOONBLAST FLAMETHROWER', build: [28.5, 4, 12, 13] },
		clodsire: { moves: 'POISON_STING EARTHQUAKE STONE_EDGE', build: [29.5, 4, 14, 10] },
		corviknight: { moves: 'SAND_ATTACK AIR_CUTTER IRON_HEAD', build: [23, 4, 12, 14] },
		cramorant: { moves: 'PECK SURF FLY', build: [26, 5, 15, 13] },
		marowak: { moves: 'MUD_SLAP BONE_CLUB ROCK_SLIDE', build: [31.5, 4, 15, 14] },
		melmetal: { moves: 'THUNDER_SHOCK DOUBLE_IRON_BASH DYNAMIC_PUNCH', build: [15.5, 4, 10, 14] },
		mimikyu: { moves: 'SHADOW_CLAW SHADOW_SNEAK PLAY_ROUGH', build: [25, 4, 14, 15] },
		ninetales_shadow: { moves: 'EMBER WEATHER_BALL_FIRE ENERGY_BALL', build: [24.5, 4, 15, 14] },
		quagsire_shadow: { moves: 'MUD_SHOT AQUA_TAIL STONE_EDGE', build: [28.5, 4, 15, 10] },
	};
	const fighter = (speciesId: string) => {
		const { moves, build } = fighters[speciesId];
		const [level, ...ivs] = build;
		return { speciesId, moveset: moves.split(' '), level, ivs };
	};

	it.each([
		['melmetal', 'mimikyu', 729],
		['melmetal', 'ninetales_shadow', 99],
		['melmetal', 'cramorant', 523],
		['mimikyu', 'melmetal', 270],
		['mimikyu', 'altaria', 864],
		['altaria', 'mimikyu', 135],
		['altaria', 'melmetal', 547],
		['cramorant', 'marowak', 869],
		['cramorant', 'clodsire', 495],
		['corviknight', 'quagsire_shadow', 610],
	])('%s against %s ends the same when it is fought with PvPoke’s IVs', (a, b, score) => {
		expect(simulateBattle(ctx, [fighter(a), fighter(b)], COUNTER_SHIELDS).ratings[0]).toBe(score);
	});
});
