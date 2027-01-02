import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import {
	decodeFighter,
	decodeLineup,
	decodeOpenLineup,
	decodeShields,
	DEFAULT_SHIELDS,
	defaultFighter,
	drawLineup,
	encodeFighter,
	encodeOpenLineup,
	encodeShields,
	fillLineup,
	placeInLineup,
} from './battle-link';
import {
	compareToAI,
	fastMovesPerThrow,
	matchupReport,
	recordBattle,
	SHIELD_COUNTS,
	shieldMatrix,
	type Shields,
	simulateBattle,
	turnClock,
	winnerOf,
} from './battle-sim';
import { simulateTeams } from './battle-stage/duel';
import { isThrown } from './battle-stage/forms';
import { buildScript, lengthOf, sidesAt, turnAt } from './battle-stage/script';
import { LEAGUE_CP } from './league-caps';
import golden from './pvp-sim/__fixtures__/golden.json';
import type { BattleLog, MoveEntry } from './pvp-sim/battle';
import { createSimContext, type SpeciesInfo } from './pvp-sim/context';
import { type RankedEntry, TeamEvaluator } from './pvp-sim/team-eval';
import { assignRoles, defenseProfile, encodeTeam, type RoleScores, type TeamSlotDescriptor } from './team-analysis';

const builder = {
	...golden.builder,
	simulator: { verified: true, changedSources: [], unknownMechanics: [] },
} as unknown as TeamBuilderData;

const league = 'great' as const;
const { species, ranking } = golden.leagues[league] as unknown as {
	species: Array<SpeciesInfo>;
	ranking: Array<RankedEntry>;
};
const byId = new Map(species.map((s) => [s.speciesId, s]));
const ctx = createSimContext(league, builder, (id) => byId.get(id), LEAGUE_CP[league]);
const fighters: Array<TeamSlotDescriptor> = ranking.map((r) => ({
	speciesId: r.speciesId,
	moveset: r.moveset.filter((m) => m !== 'none'),
}));
// a spread of matchups across the whole pool, form changers included, rather than only its top
const pairs = fighters.map((a, i) => [a, fighters[(i * 7 + 3) % fighters.length]] as const);
const movesOf = (log: BattleLog) => log.entries.filter((e): e is MoveEntry => e.category !== 'switch');
const mirrors = fighters.map((a) => [a, a] as const);
const label = (pair: readonly [TeamSlotDescriptor, TeamSlotDescriptor]) => pair.map((p) => p.speciesId).join(' v ');

describe('compareToAI', () => {
	it('goes by how far apart the two ratings are', () => {
		expect(compareToAI(900, 600)).toBe('wayBetter');
		expect(compareToAI(700, 600)).toBe('better');
		expect(compareToAI(620, 600)).toBe('same');
		expect(compareToAI(580, 600)).toBe('same');
		expect(compareToAI(300, 400)).toBe('worse');
		expect(compareToAI(100, 400)).toBe('wayWorse');
	});
	it('never says that a win is about the same as a defeat', () => {
		expect(compareToAI(501, 498)).toBe('better');
		expect(compareToAI(498, 501)).toBe('worse');
		expect(compareToAI(501, 500)).toBe('better');
		expect(compareToAI(500, 500)).toBe('same');
	});
});

describe('two with the same Attack', () => {
	const shields: Shields = [1, 1];
	/** Charged Moves used by someone who had been knocked out before. What a Cramorant spits back as it falls isn't one it throws. */
	const afterwards = (log: BattleLog) =>
		log.entries.filter((e, i) => {
			const before = i > 0 ? log.entries[i - 1].after : log.start;
			return e.category === 'charged' && !e.moveId.startsWith('GULP_MISSILE') && before[e.actor].hp <= 0;
		});

	it('knock each other out by PvPoke’s rules, which are the ones of the table', () => {
		const drawn = mirrors.filter((pair) => simulateBattle(ctx, pair, shields).winner === null);
		expect(drawn.length).toBeGreaterThan(mirrors.length / 2);
		for (const pair of drawn) expect(shieldMatrix(ctx, pair)[1][1].winner).toBeNull();
	});

	it('go one after the other in a battle that is shown: who faints does not attack anymore, and the other one wins', () => {
		let won = 0;
		for (const pair of mirrors) {
			const { log, outcome } = recordBattle(ctx, pair, shields);
			expect(afterwards(log), label(pair)).toEqual([]);
			if (outcome.winner !== null) won++;
			// what is left is two Fast Moves that land at the same time: that is a tie in the game as well
			else expect(log.entries.slice(-2).map((e) => e.category)).toEqual(['fast', 'fast']);
		}
		expect(won).toBeGreaterThan(mirrors.length / 2);
	});

	it('leave it to chance, but to the same one every time, and neither side is favoured', () => {
		const winners = mirrors.map((pair) => recordBattle(ctx, pair, shields).outcome.winner);
		expect(mirrors.map((pair) => recordBattle(ctx, pair, shields).outcome.winner)).toEqual(winners);
		for (const side of [0, 1] as const) expect(winners.filter((w) => w === side).length).toBeGreaterThan(3);
	});

	it('changes nothing for anyone else', () => {
		for (const pair of pairs) {
			if (matchupReport(ctx, pair).priority === null) continue;
			expect(recordBattle(ctx, pair, shields).outcome, label(pair)).toEqual(simulateBattle(ctx, pair, shields));
		}
	});

	it('goes for teams as well', () => {
		for (let i = 0; i + 2 < fighters.length; i += 6) {
			const team = [fighters[i], fighters[i + 1], fighters[i + 2]];
			expect(afterwards(simulateTeams(ctx, [team, team], [1, 1]))).toEqual([]);
		}
		// whole battles of teams, in which the AI simulates a lot to decide what to do
	}, 60_000);

	it('never has two Charged Moves at the same time on the clock', () => {
		let doubles = 0;
		for (const pair of [...mirrors, ...pairs]) {
			const { log } = recordBattle(ctx, pair, [2, 2]);
			const script = buildScript(log);
			// what Cramorant fires back is part of the move that hit it
			const thrown = script.hits.filter((h) => isThrown(h.entry));
			const times = thrown.map((h) => turnAt(script, log, h.start));
			doubles += thrown.filter((h, i) => i > 0 && thrown[i - 1].entry.turn === h.entry.turn).length;
			expect(new Set(times).size, label(pair)).toBe(times.length);
			expect(times.every(Number.isInteger)).toBe(true);
			expect(turnAt(script, log, script.duration)).toBe(lengthOf(log));
		}
		expect(doubles).toBeGreaterThan(5);
	});
});

describe('recordBattle', () => {
	it('is the same battle as the unrecorded one, under every number of shields', () => {
		for (const pair of pairs) {
			// with the same Attack it isn't, on purpose (see above)
			if (matchupReport(ctx, pair).priority === null) continue;
			const matrix = shieldMatrix(ctx, pair);
			for (const first of SHIELD_COUNTS) {
				for (const second of SHIELD_COUNTS) {
					const { outcome } = recordBattle(ctx, pair, [first, second]);
					expect(outcome, `${label(pair)} ${first}-${second}`).toEqual(matrix[first][second]);
				}
			}
		}
	});

	it('keeps a log that adds up to the result, also as it is played on the stage', () => {
		for (const pair of pairs) {
			const { log, outcome } = recordBattle(ctx, pair, [1, 1]);
			const script = buildScript(log);
			const last = sidesAt(script, log, script.duration);
			expect(
				[0, 1].map((side) => script.faints.some((f) => f.side === side)),
				label(pair)
			).toEqual(outcome.hp.map((hp) => hp <= 0));
			expect(winnerOf(log), label(pair)).toBe(outcome.winner);
			const moves = script.hits.map((h) => h.entry);
			expect(
				last.map((s) => s.hp),
				label(pair)
			).toEqual(outcome.hp);
			for (const side of [0, 1] as const) {
				const taken = moves.filter((e) => e.actor !== side).reduce((sum, e) => sum + e.damage, 0);
				expect(log.start[side].hp - taken, label(pair)).toBe(outcome.hp[side]);
				const shieldsUsed = moves.filter((e) => e.actor !== side && e.shielded).length;
				expect(log.start[side].shields - shieldsUsed, label(pair)).toBe(last[side].shields);
			}
		}
	});

	it('lists the moves in the order they land', () => {
		const { log } = recordBattle(ctx, pairs[0], [2, 2]);
		expect(log.entries.length).toBeGreaterThan(0);
		movesOf(log).forEach((e, i) => {
			expect(e.startTurn).toBeLessThanOrEqual(e.turn);
			if (i > 0) expect(e.turn).toBeGreaterThanOrEqual(log.entries[i - 1].turn);
		});
	});
});

describe('shieldMatrix', () => {
	// The team rating fights its two battles with the same Pokémon and here each has its own, so a matchup where that matters
	// (see battle-sim.ts) could differ: none does against this rival.
	it('gives the numbers the team rating is made of', () => {
		const evaluator = new TeamEvaluator({ league, cpCap: LEAGUE_CP[league], builder, species, ranking });
		const [rival] = fighters;
		for (const row of evaluator.matchups([rival])) {
			const fighter = fighters.find((f) => f.speciesId === row.speciesId)!;
			const matrix = shieldMatrix(ctx, [fighter, rival]);
			// PvPoke's blend: the 1-shield battle counts three times as much as the 0-shield one
			const blended = Math.round(Math.pow(matrix[0][0].ratings[0] * Math.pow(matrix[1][1].ratings[0], 3), 1 / 4));
			expect(blended, row.speciesId).toBe(row.ratings[0]);
		}
	});

	it('calls the side with the higher rating the winner', () => {
		for (const outcome of pairs.flatMap((pair) => shieldMatrix(ctx, pair).flat())) {
			const [a, b] = outcome.ratings;
			expect(outcome.winner).toBe(a === b ? null : a > b ? 0 : 1);
		}
	});
});

describe('matchupReport', () => {
	it('gives the damage the battle deals before any stat change', () => {
		for (const pair of pairs) {
			const { sides } = matchupReport(ctx, pair);
			const { log } = recordBattle(ctx, pair, [0, 0]);
			const first = movesOf(log).find((e) => e.actor === 0 && e.category === 'fast');
			// the first Fast Move, unless something already changed form or stats by then, or it was the finishing blow
			if (!first || log.entries.indexOf(first) > 1 || first.after[1].hp === 0) continue;
			expect(first.damage, label(pair)).toBe(sides[0].fast.damage);
		}
	});

	it('gives priority to the higher Attack, and to nobody in a mirror', () => {
		expect(matchupReport(ctx, [fighters[0], fighters[0]]).priority).toBeNull();
		const there = matchupReport(ctx, [fighters[0], fighters[1]]).priority;
		const back = matchupReport(ctx, [fighters[1], fighters[0]]).priority;
		expect(there).not.toBeNull();
		expect(back).toBe(there === 0 ? 1 : 0);
	});
});

describe('fastMovesPerThrow', () => {
	it('carries leftover energy into the next throw', () => {
		// 40 − 35 leaves 5, then 37 − 35 leaves 2
		expect(fastMovesPerThrow(35, 8)).toEqual([5, 4, 5]);
		expect(fastMovesPerThrow(40, 10)).toEqual([4, 4, 4]);
	});

	it('never stores more than 100 energy', () => {
		// 13 × 8 = 104, but only 100 is kept: nothing is left over
		expect(fastMovesPerThrow(100, 8)).toEqual([13, 13, 13]);
	});

	it('has nothing to say about a move that costs or gains nothing', () => {
		expect(fastMovesPerThrow(0, 8)).toEqual([]);
		expect(fastMovesPerThrow(50, 0)).toEqual([]);
	});
});

describe('turnClock', () => {
	it('reads two turns as a second', () => {
		expect(turnClock(0)).toBe('0:00.0');
		expect(turnClock(47)).toBe('0:23.5');
		expect(turnClock(130)).toBe('1:05.0');
	});
	it('only counts the turns that are over', () => {
		expect([0, 0.4, 0.99, 1, 1.5, 2, 2.01, 3].map((turns) => turnClock(turns).slice(-3))).toEqual([
			'0.0',
			'0.0',
			'0.0',
			'0.5',
			'0.5',
			'1.0',
			'1.0',
			'1.5',
		]);
	});
});

describe('battle links', () => {
	const data = {
		builder,
		gamemaster: Object.fromEntries(species.map((s) => [s.speciesId, { ...s, isMega: false, isSuperMega: false }])),
		rankList: Object.fromEntries(ranking.map((r) => [r.speciesId, r])),
	} as unknown as Parameters<typeof drawLineup>[0];
	const [top, second] = [...ranking].sort((a, b) => a.rank - b.rank);

	it('keeps a build through a link', () => {
		const slot: TeamSlotDescriptor = { ...fighters[2], ivs: [1, 14, 13], level: 22.5 };
		expect(decodeFighter(encodeFighter(slot), data)).toEqual(slot);
	});

	it('takes a species id on its own as that Pokémon with its recommended moves', () => {
		expect(decodeFighter(top.speciesId, data)).toEqual({
			speciesId: top.speciesId,
			moveset: top.moveset.filter((m) => m !== 'none'),
		});
	});

	it('drops a Pokémon or a move the league does not have', () => {
		expect(decodeFighter('missingno', data)).toBeUndefined();
		expect(decodeFighter(`${top.speciesId}-NOT_A_MOVE-NOR_THIS`, data)).toBeUndefined();
		expect(decodeFighter(null, data)).toBeUndefined();
	});

	it('starts from the best-ranked Pokémon, not the same one twice', () => {
		expect(defaultFighter(data)?.speciesId).toBe(top.speciesId);
		expect(defaultFighter(data, top.speciesId)?.speciesId).toBe(second.speciesId);
	});

	const seeded = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
	const speciesOf = (team: ReadonlyArray<TeamSlotDescriptor> | undefined) => team?.map((slot) => slot.speciesId);

	it('keeps a team through a link, in its order', () => {
		const team = drawLineup(data, seeded(1));
		if (!team) throw new Error('no team');
		const built = [{ ...team[2], ivs: [1, 14, 13] as [number, number, number], level: 20 }, team[0], team[1]];
		expect(decodeLineup(encodeTeam(built), data)).toEqual(built);
		// species on their own come with their recommended moves
		expect(decodeLineup(speciesOf(team)?.join(','), data)).toEqual(team);
	});

	it('takes only a whole team', () => {
		const team = speciesOf(drawLineup(data, seeded(1))) ?? [];
		expect(decodeLineup(team.slice(0, 2).join(','), data)).toBeUndefined();
		expect(decodeLineup([team[0], team[1], 'missingno'].join(','), data)).toBeUndefined();
		expect(decodeLineup([team[0], team[1], team[1]].join(','), data)).toBeUndefined();
		expect(decodeLineup('', data)).toBeUndefined();
		expect(decodeLineup(null, data)).toBeUndefined();
	});

	it('reads an opponent who was only picked in part, and leaves the other places open', () => {
		const [a, b] = drawLineup(data, seeded(1)) ?? [];
		const open = [undefined, b, undefined];
		expect(decodeOpenLineup(encodeOpenLineup(open), data)).toEqual(open);
		expect(decodeOpenLineup([a.speciesId, 'missingno', a.speciesId].join(','), data)).toEqual([
			a,
			undefined,
			undefined,
		]);
		for (const nobody of [null, undefined, '', ',,', 'missingno'])
			expect(decodeOpenLineup(nobody, data)).toBeUndefined();
	});

	describe('a saved Pokémon', () => {
		const [a, b, c] = drawLineup(data, seeded(1)) ?? [];
		const other = drawLineup(data, seeded(7919 * 3))?.find(
			(slot) => ![a, b, c].some(({ speciesId }) => speciesId === slot.speciesId)
		);
		if (!other) throw new Error('no other');

		it('takes the place it is picked for, an open one too', () => {
			expect(placeInLineup([a, b, c], 1, other, data)).toEqual({ place: 1, team: [a, other, c] });
			expect(placeInLineup([undefined, b, undefined], 2, other, data)).toEqual({
				place: 2,
				team: [undefined, b, other],
			});
		});

		it('takes the place of its own kind, wherever that is', () => {
			const mine: TeamSlotDescriptor = { ...c, ivs: [1, 14, 13], level: 20 };
			expect(placeInLineup([a, b, c], 0, mine, data)).toEqual({ place: 2, team: [a, b, mine] });
		});

		it('is the only Best Buddy of its team', () => {
			const buddy: TeamSlotDescriptor = { ...a, ivs: [15, 15, 15], level: 51, buddy: true };
			const placed = placeInLineup([buddy, b, c], 1, { ...other, buddy: true }, data);
			expect(placed?.team).toEqual([a, { ...other, buddy: true }, c]);
			const both: TeamSlotDescriptor = { ...buddy, level: 53, superMega: true };
			expect(placeInLineup([both, b, c], 1, { ...other, buddy: true }, data)?.team[0]).toEqual({
				...a,
				ivs: [15, 15, 15],
				level: 52,
				superMega: true,
			});
		});

		it('is no second Mega', () => {
			const megas: typeof data = {
				...data,
				gamemaster: Object.fromEntries(
					Object.entries(data.gamemaster).map(([id, info]) => [
						id,
						{ ...info, isMega: id === a.speciesId || id === other.speciesId },
					])
				),
			};
			expect(placeInLineup([a, b, c], 1, other, megas)).toBeUndefined();
			expect(placeInLineup([a, b, c], 0, other, megas)?.team).toEqual([other, b, c]);
		});
	});

	it('fills the open places with the opponents that were drawn, or others when those cannot be there', () => {
		const drawn = drawLineup(data, seeded(1)) ?? [];
		const other = drawLineup(data, seeded(7919 * 3))?.find((slot) => !speciesOf(drawn)?.includes(slot.speciesId));
		expect(fillLineup(undefined, drawn, data)).toEqual(drawn);
		expect(fillLineup([undefined, other, undefined], drawn, data)).toEqual([drawn[0], other, drawn[1]]);
		expect(fillLineup([drawn[2], undefined, undefined], drawn, data)).toEqual([drawn[2], drawn[0], drawn[1]]);
		const alone = fillLineup([drawn[0], undefined, undefined], [drawn[0]], data);
		expect(alone?.[0]).toEqual(drawn[0]);
		expect(new Set(speciesOf(alone)).size).toBe(3);
	});

	it('draws an opponent the league allows, and not always the same one', () => {
		const drawn = Array.from({ length: 40 }, (_, i) => drawLineup(data, seeded(i * 7919)));
		for (const team of drawn) {
			expect(new Set(speciesOf(team)).size).toBe(3);
			expect(decodeLineup(encodeTeam(team ?? []), data)).toEqual(team);
		}
		expect(new Set(drawn.map((team) => String(speciesOf(team)))).size).toBeGreaterThan(20);
	});

	it('draws mostly the best Pokémon, whose types go together', () => {
		const random = seeded(3);
		const drawn = Array.from({ length: 300 }, () => drawLineup(data, random) ?? []);
		const places = [...ranking].sort((a, b) => a.rank - b.rank).map((r) => r.speciesId);
		const drawnFrom = (first: number, last: number) =>
			drawn.flat().filter(({ speciesId }) => {
				const place = places.indexOf(speciesId) + 1;
				return place >= first && place <= last;
			}).length;
		expect(drawnFrom(1, 10)).toBeGreaterThan(drawnFrom(11, 20));
		expect(drawnFrom(11, 20)).toBeGreaterThan(drawnFrom(31, 40));

		const typing = (teams: ReadonlyArray<ReadonlyArray<string>>) =>
			teams.reduce(
				(sum, team) => sum + defenseProfile(team.map((id) => data.gamemaster[id].types.map(String))).score,
				0
			) / teams.length;
		const anyhow = Array.from({ length: 300 }, () =>
			Array.from({ length: 3 }, () => places[Math.floor(random() * places.length)])
		);
		expect(typing(drawn.map((team) => team.map((slot) => slot.speciesId)))).toBeGreaterThan(typing(anyhow) + 5);
	});

	it('never draws the opponent that is there already, and puts them in the order they are best played', () => {
		const random = seeded(11);
		let last = drawLineup(data, random) ?? [];
		for (let i = 0; i < 60; i++) {
			const next = drawLineup(data, random, last) ?? [];
			expect(new Set([...next, ...last].map((slot) => slot.speciesId)).size).toBeGreaterThan(3);
			const roles = assignRoles(next.map(({ speciesId }) => data.rankList[speciesId] as unknown as RoleScores));
			if (roles && roles.margin > 0) expect(roles.order).toEqual({ lead: 0, switch: 1, closer: 2 });
			last = next;
		}
	});

	it('draws the best teams of the league when it knows them, the best Pokémon the more often', () => {
		const random = seeded(5);
		const places = [...ranking].sort((x, y) => x.rank - y.rank).map((r) => r.speciesId);
		const teams = Array.from({ length: 400 }, () => ({
			members: (drawLineup(data, random) ?? []).map(({ speciesId, moveset }) => ({ speciesId, moveset: [...moveset] })),
		}));
		const keyOf = (team: ReadonlyArray<{ speciesId: string }>) => String(team.map((slot) => slot.speciesId).sort());
		const known = new Set(teams.map(({ members }) => keyOf(members)));
		const drawn = Array.from({ length: 300 }, () => drawLineup(data, random, [], teams) ?? []);
		expect(drawn.filter((team) => known.has(keyOf(team))).length).toBeGreaterThan(250);
		const share = (from: number, to: number) =>
			drawn.flat().filter(({ speciesId }) => places.slice(from, to).includes(speciesId)).length;
		expect(share(0, 15)).toBeGreaterThan(share(30, 45));
		expect(new Set(drawn.flat().map((slot) => slot.speciesId)).size).toBeGreaterThan(places.length / 2);
	});

	it('draws nobody who was there lately', () => {
		const random = seeded(23);
		const teams = Array.from({ length: 200 }, () => ({
			members: (drawLineup(data, random) ?? []).map(({ speciesId, moveset }) => ({ speciesId, moveset: [...moveset] })),
		}));
		for (const known of [[], teams]) {
			let recent: Array<TeamSlotDescriptor> = [];
			for (let i = 0; i < 40; i++) {
				const next = drawLineup(data, random, recent, known) ?? [];
				expect(next).toHaveLength(3);
				for (const { speciesId } of next) expect(speciesOf(recent)).not.toContain(speciesId);
				recent = [...next, ...recent].slice(0, 9);
			}
		}
	});

	it('reads the shields, and falls back to two each', () => {
		expect(DEFAULT_SHIELDS).toEqual([2, 2]);
		const shields: Shields = [1, 0];
		expect(decodeShields(encodeShields(shields))).toEqual(shields);
		for (const bad of [null, '', '3-1', '1', '1-1-1', 'a-b']) expect(decodeShields(bad)).toEqual(DEFAULT_SHIELDS);
	});
});
