import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../../DTOs/ITeamBuilder';
import { type TeamSlots, teamUp, winnerOf } from '../battle-sim';
import { LEAGUE_CP } from '../league-caps';
import golden from '../pvp-sim/__fixtures__/golden.json';
import type { BattleLog, MoveEntry, SwitchEntry } from '../pvp-sim/battle';
import { SWITCH_TIME } from '../pvp-sim/battle';
import { createSimContext, type SpeciesInfo } from '../pvp-sim/context';
import type { RankedEntry } from '../pvp-sim/team-eval';
import { makeCoach, makeSparring } from './coach';
import { Duel, REPLACE_MS, simulateTeams } from './duel';
import { buildScript, INTRO_MS, sidesAt } from './script';

const { species, ranking } = golden.leagues.great as unknown as {
	species: Array<SpeciesInfo>;
	ranking: Array<RankedEntry>;
};
const byId = new Map(species.map((s) => [s.speciesId, s]));
const builder = {
	...golden.builder,
	simulator: { verified: true, changedSources: [], unknownMechanics: [] },
} as unknown as TeamBuilderData;
const ctx = createSimContext('great', builder, (id) => byId.get(id), LEAGUE_CP.great);
const slots = ranking.map((r) => ({ speciesId: r.speciesId, moveset: r.moveset.filter((m) => m !== 'none') }));

/** Teams from all over the pool, form changers included. */
const teamAt = (i: number): TeamSlots => [0, 13, 29].map((step) => slots[(i + step) % slots.length]);
const matches = slots.map((_, i) => [teamAt(i), teamAt((i * 5 + 7) % slots.length)] as const);
const label = (match: readonly [TeamSlots, TeamSlots]) =>
	match.map((team) => team.map((s) => s.speciesId).join('+')).join(' v ');

const seeded = (seed: number) => () => {
	seed = (seed * 1664525 + 1013904223) % 4294967296;
	return seed / 4294967296;
};

const FRAME = 16;
const play = (duel: Duel, each: (duel: Duel) => void, watch?: (duel: Duel) => void) => {
	for (let frames = 0; !duel.finished; frames++) {
		if (frames > 60 * 60 * 20) throw new Error('the duel never ends');
		each(duel);
		duel.tick(FRAME);
		watch?.(duel);
	}
	return duel;
};
/** Attacks, throws and shields all it can. */
const fight = (duel: Duel) => {
	if (duel.ask?.kind === 'shield') duel.answerShield(true);
	else if (duel.ask) duel.switchTo(duel.reserves[0]);
	else if (!duel.throwMove(0) && !duel.throwMove(1)) duel.press();
};
/** …and switches as often as it can. */
const restless = (duel: Duel) => {
	if (!duel.ask && duel.ms > INTRO_MS + 3000 && duel.reserves.length > 0) duel.switchTo(duel.reserves.at(-1)!);
	if (duel.called === undefined || duel.ask) fight(duel);
};

const swapsOf = (log: BattleLog) => log.entries.filter((e): e is SwitchEntry => e.category === 'switch');
const movesOf = (log: BattleLog) => log.entries.filter((e): e is MoveEntry => e.category !== 'switch');

/** Follows a battle entry by entry, checking that each one only does what it says. */
const check = (log: BattleLog, name: string) => {
	let before = log.start;
	for (const e of log.entries) {
		const other = e.actor === 0 ? 1 : 0;
		const [mine, theirs] = [e.after[e.actor], e.after[other]];
		for (const state of e.after) {
			expect(state.team[state.slot], name).toBe(state.hp);
			expect(state.energy, name).toBeGreaterThanOrEqual(0);
			expect(state.energy, name).toBeLessThanOrEqual(100);
			expect(state.shields, name).toBeGreaterThanOrEqual(0);
		}
		if (e.category === 'switch') {
			expect(mine.slot, name).toBe(e.slot);
			expect(mine.slot, name).not.toBe(before[e.actor].slot);
			expect(mine.hp, name).toBeGreaterThan(0);
			expect(before[e.actor].hp <= 0, name).toBe(e.fainted);
			// only who is on the field changes: not anyone's HP, nor the shields
			expect(mine.team, name).toEqual(before[e.actor].team);
			expect(mine.shields, name).toBe(before[e.actor].shields);
			expect(theirs, name).toEqual(before[other]);
		} else {
			expect([mine.slot, theirs.slot], name).toEqual([before[e.actor].slot, before[other].slot]);
			expect(before[other].hp - theirs.hp, name).toBe(e.damage);
			expect(before[other].shields - theirs.shields, name).toBe(e.shielded ? 1 : 0);
			theirs.team.forEach((hp, slot) => slot !== theirs.slot && expect(hp, name).toBe(before[other].team[slot]));
		}
		before = e.after;
	}
	// a side goes on for as long as it has anyone
	const left = before.map((s) => s.team.filter((hp) => hp > 0).length);
	expect(winnerOf(log), name).toBe(left[0] === left[1] && left[0] === 0 ? null : winnerOf(log));
	return left;
};

/** How long a battle is at some turn, as its time limit counts it: ten seconds for each Charged Move. */
const timeOf = (log: BattleLog, turn: number) => {
	const thrown = movesOf(log).filter((e) => e.category === 'charged' && e.turn < turn).length;
	return (turn - 1) * 500 + thrown * 10000;
};

describe('a battle of two teams', () => {
	it('goes on until one of them has nobody left, whoever plays', () => {
		let switched = 0;
		matches.forEach((match, i) => {
			const name = label(match);
			const log = simulateTeams(ctx, match, [2, 2]);
			const left = check(log, name);
			if (timeOf(log, log.turns) < 230000) expect(Math.min(...left), name).toBe(0);
			switched += swapsOf(log).filter((e) => !e.fainted).length;

			const duel = play(new Duel(ctx, match, [2, 2], seeded(i)), i % 2 ? fight : restless);
			check(duel.log, name);
			expect(duel.winner, name).toBe(winnerOf(duel.log));
			sidesAt(duel.script, duel.log, duel.script.duration).forEach((state, side) => {
				const last = duel.log.entries.at(-1)!.after[side];
				expect(state, name).toMatchObject({ slot: last.slot, team: last.team, shields: last.shields });
				expect(state.hp, name).toBeCloseTo(last.hp, 6);
			});
		});
		// the AI switches, and not all the time
		expect(switched).toBeGreaterThan(matches.length * 0.5);
		expect(switched).toBeLessThan(matches.length * 6);
		// dozens of whole battles: on a busy computer they need more than the usual five seconds
	}, 30_000);

	it('is the same one every time it is simulated', () => {
		expect(simulateTeams(ctx, matches[3], [2, 2])).toEqual(simulateTeams(ctx, matches[3], [2, 2]));
	});

	it('makes both sides wait before they switch again, but not after a faint', () => {
		let checked = 0;
		matches.forEach((match, i) => {
			const { log } = play(new Duel(ctx, match, [2, 2], seeded(i)), restless);
			for (const side of [0, 1] as const) {
				const times = swapsOf(log)
					.filter((e) => e.actor === side && !e.fainted)
					.map((e) => e.turn * 500);
				for (let k = 1; k < times.length; k++) {
					expect(times[k] - times[k - 1], label(match)).toBeGreaterThanOrEqual(SWITCH_TIME);
					checked++;
				}
			}
		});
		expect(checked).toBeGreaterThan(3);
	});

	it('costs a turn to switch, and the new one takes the hits of that turn', () => {
		let hits = 0;
		matches.forEach((match, i) => {
			const { log } = play(new Duel(ctx, match, [2, 2], seeded(i)), restless);
			for (const swap of swapsOf(log)) {
				const since = log.entries.slice(log.entries.indexOf(swap) + 1);
				const own = since.find((e) => e.actor === swap.actor && e.category !== 'switch') as MoveEntry | undefined;
				if (own) expect(own.startTurn, label(match)).toBeGreaterThan(swap.turn);
				const hit = since.find((e) => e.turn === swap.turn && e.actor !== swap.actor);
				if (hit && !swap.fainted) {
					hits++;
					expect(hit.after[swap.actor].slot).toBe(swap.slot);
				}
			}
		});
		expect(hits).toBeGreaterThan(10);
	});

	it('keeps the HP and energy of who leaves, and not their stat changes', () => {
		let returned = 0;
		matches.forEach((match, i) => {
			const { log } = play(new Duel(ctx, match, [2, 2], seeded(i)), restless);
			const energy = [new Map<number, number>(), new Map<number, number>()];
			let before = log.start;
			for (const e of log.entries) {
				if (e.category === 'switch') {
					energy[e.actor].set(before[e.actor].slot, before[e.actor].energy);
					const now = e.after[e.actor];
					expect(now.energy, label(match)).toBe(energy[e.actor].get(e.slot) ?? 0);
					// a busted Mimikyu's lower Defense is its form's
					if (now.formId !== 'mimikyu_busted') expect(now.buffs).toEqual([0, 0]);
					if (energy[e.actor].has(e.slot)) returned++;
				}
				before = e.after;
			}
		});
		expect(returned).toBeGreaterThan(5);
	});
});

describe('the player of a team', () => {
	const match = matches[0];

	it('is asked who comes next, and gets the first one left when they do not say', () => {
		const duel = new Duel(ctx, match, [0, 0], seeded(1));
		const asked: Array<number> = [];
		play(duel, () => {
			if (duel.ask?.kind === 'replace' && asked.at(-1) !== duel.ask.start) asked.push(duel.ask.start);
		});
		expect(duel.winner).toBe(1);
		// the last one comes by itself
		expect(asked).toHaveLength(1);
		const swaps = duel.script.swaps.filter((s) => s.entry.actor === 0);
		expect(swaps.map((s) => s.entry.slot)).toEqual([1, 2]);
		expect(swaps[0].start - asked[0]).toBeGreaterThanOrEqual(REPLACE_MS);
	});

	it('has everything happen on a tick, simulated or played', () => {
		matches.slice(0, 16).forEach((teams, i) => {
			const random = seeded(i + 50);
			const played = play(new Duel(ctx, teams, [2, 2], seeded(i)), (d) => random() < 0.15 && restless(d)).script;
			for (const script of [played, buildScript(simulateTeams(ctx, teams, [2, 2]))]) {
				const times = [
					script.duration,
					...script.pauses.flat(),
					...script.faints.map((f) => f.at),
					...script.swaps.flatMap((s) => [s.start, s.end]),
					...script.hits.flatMap((h) => [h.start, h.impact, h.back]),
				];
				expect(
					times.filter((ms) => ms % 500 !== 0),
					label(teams)
				).toEqual([]);
			}
		});
	});

	it('gets who they pick, right away', () => {
		const duel = new Duel(ctx, match, [0, 0], seeded(1));
		play(duel, () => {
			if (duel.ask?.kind === 'replace') duel.switchTo(duel.reserves.at(-1)!);
		});
		const swaps = duel.script.swaps.filter((s) => s.entry.actor === 0);
		expect(swaps.map((s) => s.entry.slot)).toEqual([2, 1]);
	});

	it('can only switch to someone who is there and can battle, and only once the time has passed', () => {
		const duel = new Duel(ctx, match, [0, 0], seeded(2));
		expect(duel.switchTo(0)).toBe(false);
		expect(duel.switchTo(3)).toBe(false);
		expect(duel.switchTo(1)).toBe(true);
		expect(duel.called).toBe(1);
		for (let ms = 0; ms < INTRO_MS + 1000; ms += FRAME) duel.tick(FRAME);
		expect(duel.slot).toBe(1);
		expect(duel.called).toBeUndefined();
		expect(duel.switchWait).toBeGreaterThan(SWITCH_TIME - 2000);
		expect(duel.reserves).toEqual([0, 2]);
		expect(duel.switchTo(0)).toBe(false);
	});

	it('does what they asked for last: a move or a switch', () => {
		const duel = new Duel(ctx, match, [0, 0], seeded(3));
		play(duel, () => {
			if (duel.called !== undefined) return;
			const switched = duel.log.entries.some((e) => e.category === 'switch');
			if (duel.ask || switched || !duel.throwMove(0)) return fight(duel);
			expect(duel.switchTo(2)).toBe(true);
		});
		const first = duel.log.entries.find((e) => e.actor === 0 && e.category !== 'fast');
		expect(first).toMatchObject({ category: 'switch', slot: 2 });
	});

	it('never sees anything of the past change', () => {
		const duel = new Duel(ctx, matches[5], [2, 2], seeded(4));
		let last = sidesAt(duel.script, duel.log, 0);
		play(duel, restless, () => {
			const now = sidesAt(duel.script, duel.log, duel.ms);
			now.forEach((state, side) => {
				if (state.slot !== last[side].slot) return;
				expect(state.hp).toBeLessThanOrEqual(last[side].hp + 1e-9);
				expect(last[side].hp - state.hp).toBeLessThan(duel.log.start[side].team[state.slot] * 0.12);
			});
			last = now;
		});
	});
});

describe('the AI against a player', () => {
	it('does not know which Charged Move is coming when it decides on a shield', () => {
		let [differ, shielded, taken] = [0, 0, 0];
		matches.forEach((match, i) => {
			const costs = match[0][0].moveset.slice(1).map((id) => ctx.moves[id].energy);
			if (costs.length < 2) return;
			/** The same battle up to the same moment, with the energy for both moves; then one of the two. */
			const thrown = [0, 1].map((slot) => {
				const duel = new Duel(ctx, match, [2, 1], seeded(i));
				const first = () => movesOf(duel.log).find((e) => e.actor === 0 && e.category === 'charged');
				while (!duel.over && !first() && duel.slot === 0) {
					const { energy } = (duel.log.entries.at(-1)?.after ?? duel.log.start)[0];
					if (duel.ask) fight(duel);
					else if (energy < Math.max(...costs) || !duel.throwMove(slot)) duel.press();
					duel.tick(FRAME);
				}
				return first();
			});
			const [one, other] = thrown;
			if (!one || !other) return;
			expect(one.turn, label(match)).toBe(other.turn);
			expect(one.moveId, label(match)).not.toBe(other.moveId);
			expect(one.shielded, label(match)).toBe(other.shielded);
			differ++;
			if (one.shielded) shielded++;
			else taken++;
		});
		expect(differ).toBeGreaterThan(20);
		// it does not just always do the same
		expect(shielded).toBeGreaterThan(0);
		expect(taken).toBeGreaterThan(0);
	});

	it('does not know what the player does in a turn when it decides on its own', () => {
		let decided = 0;
		const kinds = new Set<string>();
		matches.forEach((match, i) => {
			/** What the AI begins in that turn, when the player does `last` in it after the same battle until then. */
			const answerTo = (turn: number, last: 'fast' | number | undefined) => {
				const random = seeded(i);
				const { battle, teams } = teamUp(ctx, match, [1, 1]);
				const log: BattleLog = { start: [] as unknown as BattleLog['start'], entries: [], turns: 0 };
				const coach = makeCoach(1, battle, teams, makeSparring(ctx, match), log, random);
				let asked = false;
				const act = () => {
					if (battle.getTurns() !== turn) return 'fast' as const;
					asked = true;
					return last;
				};
				const steps = battle.duel({ player: { side: 0, act }, coaches: [undefined, coach], random }, log);
				for (let step = steps.next(); !step.done; ) {
					const { kind } = step.value;
					if (kind === 'end' && battle.getTurns() === turn) {
						const can =
							typeof last !== 'number' || battle.getActive(0).energy >= battle.getActive(0).chargedMoves[last]?.energy;
						const own = battle.getPendingActions().find((a) => a.actor === 1 && a.turn === turn);
						return asked && can ? `${own?.type} ${own?.value}` : undefined;
					}
					step = steps.next(kind === 'replace' ? battle.getReserves(0)[0] : false);
				}
				return undefined;
			};
			for (let turn = 6; turn < 60; turn += 3) {
				const answers = (['fast', undefined, 0, 1] as const).map((last) => answerTo(turn, last));
				// only where the player really could have done each of them
				if (answers.includes(undefined)) continue;
				expect(new Set(answers).size, `${label(match)}, turn ${turn}`).toBe(1);
				const [kind] = answers[0]!.split(' ');
				if (kind === 'undefined') continue; // in the middle of a Fast Move
				kinds.add(kind);
				decided++;
			}
		});
		expect(decided).toBeGreaterThan(50);
		expect(kinds).toContain('charged');
		expect(kinds).toContain('fast');
	});
});
