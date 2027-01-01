import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import { atOnce, frameAt, marksOf, momentsOf, placeInRow, tellBattle, ticksOf } from './battle-report';
import { recordBattle, winnerOf } from './battle-sim';
import { simulateTeams } from './battle-stage/duel';
import { buildScript, turnAt } from './battle-stage/script';
import { LEAGUE_CP } from './league-caps';
import golden from './pvp-sim/__fixtures__/golden.json';
import { createSimContext, type SpeciesInfo } from './pvp-sim/context';
import type { RankedEntry } from './pvp-sim/team-eval';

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
const slots = ranking.map((r) => ({ speciesId: r.speciesId, moveset: r.moveset.filter((m) => m !== 'none') }));
const slot = (i: number) => slots[i % slots.length];

const singles = Array.from({ length: 12 }, (_, i) => recordBattle(ctx, [slot(i), slot(i * 7 + 3)], [2, 2]).log);
const twins = Array.from({ length: 12 }, (_, i) => recordBattle(ctx, [slot(i), slot(i)], [1, 1]).log);
const teams = Array.from({ length: 4 }, (_, i) =>
	simulateTeams(
		ctx,
		[
			[slot(i), slot(i + 5), slot(i + 11)],
			[slot(i + 2), slot(i + 8), slot(i + 17)],
		],
		[2, 2]
	)
);
const battles = [...singles, ...twins, ...teams].map((log) => ({ log, winner: winnerOf(log) }));

describe('tellBattle', () => {
	it('has everything happen when the phone shows it', () => {
		for (const { log, winner } of battles) {
			const script = buildScript(log);
			const { frames } = tellBattle(log, winner);
			for (const event of script.events) {
				// a Fast Move is seen to land, everything else to begin
				const seen = turnAt(
					script,
					log,
					'shown' in event || event.entry.category !== 'fast' ? event.start : event.impact
				);
				const told = frames.find(({ entry }) => entry === event.entry);
				if (event.entry.category === 'charged') expect(told?.at).toBe(seen);
				else expect(Math.abs((told?.at ?? -9) - seen)).toBeLessThanOrEqual(1);
			}
		}
	});

	it('leaves no gap in who was on the field, and ends the way the battle did', () => {
		for (const { log, winner } of battles) {
			const { stints, deeds, turns } = tellBattle(log, winner);
			const end = log.entries[log.entries.length - 1].after;
			for (const side of [0, 1] as const) {
				expect(stints[side][0].from).toBe(0);
				expect(stints[side].at(-1)?.to).toBe(turns);
				stints[side].slice(1).forEach(({ from }, i) => expect(from).toBe(stints[side][i].to));
				expect(deeds[side].map(({ hp }) => hp)).toEqual(end[side].team);
			}
		}
	});

	it('gives every Pokémon the damage it did: all of it together is what the other side lost', () => {
		for (const { log, winner } of battles) {
			const { deeds } = tellBattle(log, winner);
			for (const side of [0, 1] as const) {
				const dealt = deeds[side].reduce((sum, { damage }) => sum + damage, 0);
				const lost = deeds[side === 0 ? 1 : 0].reduce((sum, { hp, maxHp }) => sum + maxHp - hp, 0);
				expect(dealt).toBeGreaterThanOrEqual(lost);
			}
		}
	});

	it('names the best of a team that won, and nobody one against one', () => {
		for (const { log, winner } of battles) {
			const { best, margin } = tellBattle(log, winner);
			const alone = log.start[0].team.length === 1;
			expect(best?.side).toBe(alone || winner === null ? undefined : winner);
			expect(margin === undefined).toBe(winner === null);
		}
	});
});

describe('frameAt', () => {
	it('starts with the start and ends with the end', () => {
		const { log, winner } = battles[0];
		const story = tellBattle(log, winner);
		expect(frameAt(story, 0).sides[0].hp).toBe(log.start[0].hp);
		expect(frameAt(story, story.turns).sides).toEqual(log.entries[log.entries.length - 1].after);
	});
});

describe('ticksOf', () => {
	it('is at whole seconds, from zero, and never too many', () => {
		expect(ticksOf(45)).toEqual([0, 10, 20, 30, 40]);
		for (const turns of [1, 37, 90, 200, 480, 900]) {
			const ticks = ticksOf(turns);
			expect(ticks[0]).toBe(0);
			expect(ticks.length).toBeLessThanOrEqual(9);
			expect(ticks.every((n) => n % 2 === 0 && n <= turns)).toBe(true);
		}
	});
});

describe('momentsOf', () => {
	it('tells of everyone who faints, once, whatever move it was', () => {
		for (const { log, winner } of battles) {
			const story = tellBattle(log, winner);
			const fainted = momentsOf(story).filter(({ fate }) => fate === 'fainted');
			const told = fainted.map(({ side, slot }) => `${side}-${slot}`).sort();
			const out = ([0, 1] as const).flatMap((side) =>
				story.deeds[side].flatMap(({ hp }, slot) => (hp <= 0 ? [`${side}-${slot}`] : []))
			);
			expect(told).toEqual(out.sort());
		}
		const byFast = battles.flatMap(({ log, winner }) =>
			momentsOf(tellBattle(log, winner)).filter(({ fate, entry }) => fate === 'fainted' && entry.category === 'fast')
		);
		expect(byFast.length).toBeGreaterThan(0);
	});

	it('has them faint after what did it and before the next one comes in', () => {
		for (const { log, winner } of battles) {
			const moments = momentsOf(tellBattle(log, winner));
			moments.forEach((moment, i) => {
				if (moment.fate !== 'fainted') return;
				const { side, at, entry } = moment;
				expect(entry.actor).not.toBe(side);
				if (entry.category === 'charged') {
					const cause = moments.findIndex((m) => m.entry === entry && !m.fate);
					expect(cause).toBeGreaterThanOrEqual(0);
					expect(cause).toBeLessThan(i);
				}
				const next = moments.slice(i + 1).find((m) => m.side === side && m.entry.category === 'switch');
				if (!next) return;
				// as in PvPoke, the turn after a Charged Move may come first: whoever is still there can switch in it
				if (entry.category === 'charged') expect([at, at + 1]).toContain(next.at);
				else expect(next.at).toBe(at);
			});
		}
	});
});

describe('the ones that change their form', () => {
	const CHANGERS = {
		aegislash_shield: ['blade', 'shield'],
		mimikyu: ['busted'],
		minior_core: ['shell'],
		morpeko_full_belly: ['hungry', 'full'],
		cramorant: ['caught'],
	};
	const told = Object.entries(CHANGERS).map(([id, fates]) => {
		const own = slots.find((s) => s.speciesId === id)!;
		const moments = slots
			.filter((_, i) => i % 4 === 0)
			.flatMap((foe) => [
				[own, foe],
				[foe, own],
			])
			.map(([a, b]) => recordBattle(ctx, [a, b], [1, 1]).log)
			.map((log) => momentsOf(tellBattle(log, winnerOf(log))));
		return { id, fates, moments };
	});

	it('have every change told', () => {
		for (const { id, fates, moments } of told) {
			const seen = new Set(moments.flat().map(({ fate }) => fate));
			for (const fate of fates) expect(seen, id).toContain(fate);
			// the one that Cramorant spits is a move
			expect(seen, id).not.toContain('spat');
			expect(seen, id).not.toContain('other');
		}
		const missiles = told
			.find(({ id }) => id === 'cramorant')!
			.moments.flat()
			.filter(({ entry, fate }) => !fate && entry.category === 'charged' && entry.moveId.startsWith('GULP_MISSILE'));
		expect(missiles.length).toBeGreaterThan(0);
		for (const { formId } of missiles) expect(formId).toMatch(/^cramorant_g/);
	});

	it('change after a move only while there is a battle left to change for', () => {
		let last = 0;
		for (const { moments } of told) {
			for (const of of moments) {
				const end = of.at(-1);
				if (end?.fate !== 'fainted') continue;
				last++;
				for (const { entry, fate } of of)
					if (entry === end.entry) expect(['hungry', 'full', 'caught']).not.toContain(fate);
			}
		}
		expect(last).toBeGreaterThan(0);
	});

	it('are seen in the form they did it in', () => {
		for (const { moments } of told) {
			for (const of of moments) {
				of.forEach(({ entry, side, formId, fate }, i) => {
					if (fate !== 'blade' && fate !== 'hungry' && fate !== 'full') return;
					const move = of.findIndex((m) => m.entry === entry && m.side === side && !m.fate);
					// it draws its blade, and strikes; the others strike, and change
					expect(move > i).toBe(fate === 'blade');
					expect(formId).toBe({ blade: 'aegislash_blade', hungry: 'morpeko_hangry', full: 'morpeko_full_belly' }[fate]);
					expect(of[move].formId).toBe(
						{ blade: 'aegislash_blade', hungry: 'morpeko_full_belly', full: 'morpeko_hangry' }[fate]
					);
				});
			}
		}
	});
});

describe('marksOf', () => {
	it('shows everyone who comes in, who falls, and the winner, on their side and in order', () => {
		for (const { log, winner } of battles) {
			const story = tellBattle(log, winner);
			const marks = marksOf(story, winner);
			for (const side of [0, 1] as const) {
				const own = marks[side];
				const { slot, formId } = log.start[side];
				expect(own[0]).toEqual({ kind: 'lead', at: 0, slot, formId });
				expect(own.map(({ at }) => at)).toEqual(own.map(({ at }) => at).sort((a, b) => a - b));
				const count = (...kinds: Array<string>) => own.filter(({ kind }) => kinds.includes(kind)).length;
				expect(count('fainted')).toBe(story.deeds[side].filter(({ hp }) => hp <= 0).length);
				expect(count('switch', 'next')).toBe(
					log.entries.filter(({ category, actor }) => category === 'switch' && actor === side).length
				);
				expect(count('won')).toBe(winner === side ? 1 : 0);
				expect(count('form')).toBe(
					momentsOf(story).filter((m) => m.side === side && m.fate && m.fate !== 'fainted').length
				);
				// after someone fell the next one was sent in, any other time it was a switch
				own.forEach(({ kind, slot: comes, from }, i) => {
					expect(from !== undefined).toBe(kind === 'switch');
					if (from) {
						expect(from.slot).not.toBe(comes);
						expect(from.slot).toBe(own[i - 1].slot);
					}
					if (kind === 'next') expect(own[i - 1].kind).toBe('fainted');
					if (kind === 'switch') expect(own[i - 1].kind).not.toBe('fainted');
				});
			}
		}
	});
});

describe('atOnce', () => {
	it('puts together what happens in the same turn, and nothing else', () => {
		expect(atOnce([])).toEqual([]);
		expect(atOnce([{ at: 0 }, { at: 3 }, { at: 3 }, { at: 4 }]).map((l) => l.length)).toEqual([1, 2, 1]);
		for (const { log, winner } of battles) {
			for (const marks of marksOf(tellBattle(log, winner), winner)) {
				const groups = atOnce(marks);
				expect(groups.flat()).toEqual(marks);
				expect(new Set(groups.map(([{ at }]) => at)).size).toBe(groups.length);
			}
		}
	});
});

describe('placeInRow', () => {
	const row = (...starts: Array<number>) => starts.map((start) => ({ start, width: 30 }));

	it('leaves what has room where it wants to be', () => {
		expect(placeInRow(row(0, 100, 270), 300)).toEqual([0, 100, 270]);
		expect(placeInRow([], 300)).toEqual([]);
	});
	it('moves what is too close apart, and no further', () => {
		expect(placeInRow(row(100, 110), 300)).toEqual([90, 120]);
		expect(placeInRow(row(0, 10, 200), 300)).toEqual([0, 30, 200]);
		expect(placeInRow(row(100, 265, 268), 300)).toEqual([100, 240, 270]);
	});
	it('keeps the order, stays inside, and covers nothing while there is room', () => {
		let seed = 5;
		const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
		for (let round = 0; round < 200; round++) {
			const things = Array.from({ length: 8 }, () => ({ start: random() * 330 - 30, width: 20 + random() * 15 }));
			const places = placeInRow(things, 300);
			places.forEach((x, i) => {
				expect(x).toBeGreaterThanOrEqual(-1e-6);
				expect(x + things[i].width).toBeLessThanOrEqual(300 + 1e-6);
				if (i > 0) expect(x).toBeGreaterThanOrEqual(places[i - 1] + things[i - 1].width - 1e-6);
			});
		}
	});
	it('overlaps evenly when there are too many', () => {
		expect(placeInRow(row(0, 0, 50, 60, 70), 90)).toEqual([0, 15, 30, 45, 60]);
	});
});
