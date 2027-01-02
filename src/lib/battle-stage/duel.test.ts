import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../../DTOs/ITeamBuilder';
import { recordBattle } from '../battle-sim';
import { LEAGUE_CP } from '../league-caps';
import golden from '../pvp-sim/__fixtures__/golden.json';
import type { BattleLogEntry, MoveEntry } from '../pvp-sim/battle';
import { createSimContext, type SpeciesInfo } from '../pvp-sim/context';
import type { RankedEntry } from '../pvp-sim/team-eval';
import type { TeamSlotDescriptor } from '../team-analysis';
import { Duel } from './duel';
import {
	ATTACK,
	BEAT_MS,
	buildScript,
	CHARGE_MS,
	INTRO_MS,
	MINIGAME_MS,
	SETTLE_MS,
	sidesAt,
	type StageScript,
	TURN_MS,
	WARNING_MS,
} from './script';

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
const slots: Array<TeamSlotDescriptor> = ranking.map((r) => ({
	speciesId: r.speciesId,
	moveset: r.moveset.filter((m) => m !== 'none'),
}));

/** Random numbers that are the same in every run. */
const seeded = (seed: number) => () => {
	seed = (seed * 1664525 + 1013904223) % 4294967296;
	return seed / 4294967296;
};

const moves = (entries: ReadonlyArray<BattleLogEntry>) =>
	entries.filter((e): e is MoveEntry => e.category !== 'switch');

const FRAME = 16;
/** Plays a duel to its end, `each` frame doing what a player would; `watch` sees every frame. */
const play = (duel: Duel, each: (duel: Duel) => void, watch?: (duel: Duel) => void) => {
	for (let frames = 0; !duel.finished; frames++) {
		if (frames > 60 * 60 * 10) throw new Error('the duel never ends');
		each(duel);
		duel.tick(FRAME);
		watch?.(duel);
	}
};
const ctxCosts = (slot: TeamSlotDescriptor) => slot.moveset.slice(1).map((id) => ctx.moves[id].energy);
/** The battle has no other times than the ends of its turns. */
const expectOnTicks = (script: StageScript, label: string) => {
	const times = [
		script.result,
		script.duration,
		...script.pauses.flat(),
		...script.faints.map((f) => f.at),
		...script.swaps.flatMap((s) => [s.start, s.end]),
		...script.hits.flatMap((h) => [h.start, h.thrown, h.impact, h.back]),
	];
	expect(
		times.filter((ms) => ms % TURN_MS !== 0),
		label
	).toEqual([]);
};
/** Attacks all the time, throws whatever is ready and uses every shield. */
const keen = (duel: Duel) => {
	if (duel.ask) duel.answerShield(true);
	else if (!duel.throwMove(0) && !duel.throwMove(1)) duel.press();
};

describe('a simulated battle', () => {
	it('is on the same ticks, with the same turn between the energy of a Charged Move and the move', () => {
		slots.forEach((mine, i) => {
			const theirs = slots[(i * 7 + 3) % slots.length];
			const { log } = recordBattle(ctx, [mine, theirs], [1, 1]);
			const script = buildScript(log);
			expectOnTicks(script, mine.speciesId);
			script.hits.forEach((hit, k) => {
				if (hit.entry.category !== 'charged') return;
				const paid = script.hits.slice(0, k).findLast((h) => h.entry.actor === hit.entry.actor);
				if (paid) expect(hit.start - paid.impact, mine.speciesId).toBeGreaterThanOrEqual(TURN_MS);
			});
		});
	});
});

describe('Duel', () => {
	it('is over for every kind of matchup, with a log that adds up', () => {
		slots.forEach((mine, i) => {
			const pair = [mine, slots[(i * 7 + 3) % slots.length]] as const;
			const label = pair.map((p) => p.speciesId).join(' v ');
			const duel = new Duel(ctx, [[pair[0]], [pair[1]]], [1, 1], seeded(i));
			play(duel, keen);
			const { log, winner, script } = duel;
			expect(winner, label).not.toBeUndefined();
			sidesAt(script, log, script.duration).forEach((state, side) => {
				const taken = moves(log.entries)
					.filter((e) => e.actor !== side)
					.reduce((sum, e) => sum + e.damage, 0);
				expect(state.hp, label).toBeCloseTo(log.start[side].hp - taken, 6);
				if (winner === side) expect(state.hp, label).toBeGreaterThan(0);
			});
		});
	});

	it('never shows anything the player could not have seen yet change', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [2, 2], seeded(1));
		let last = [Infinity, Infinity];
		play(duel, keen, () => {
			const hp = sidesAt(duel.script, duel.log, duel.ms).map((s) => s.hp);
			hp.forEach((n, side) => {
				// down, and never by more than a frame's worth of the slide: no hit lands in the past
				expect(n).toBeLessThanOrEqual(last[side] + 1e-9);
				if (last[side] < Infinity) expect(last[side] - n).toBeLessThan(duel.log.start[side].hp * 0.12);
			});
			last = hp;
		});
	});

	it('takes the time the game takes: a Fast Move lands at the end of its last turn', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [0, 0], seeded(2));
		duel.press();
		play(duel, (d) => d.press());
		const first = duel.script.hits.find((h) => h.entry.actor === 0)!;
		expect(first.start).toBe(INTRO_MS);
		expect(first.impact).toBe(INTRO_MS + first.entry.turn * TURN_MS);
	});

	it('loses, and counts the turns, when the player does nothing', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [2, 2], seeded(3));
		play(duel, () => undefined);
		expect(duel.winner).toBe(1);
		expect(duel.idleTurns).toBeGreaterThan(5);
		expect(duel.log.entries.every((e) => e.actor === 1)).toBe(true);
		// it was asked, and never answered
		expect(moves(duel.log.entries).some((e) => e.shielded)).toBe(false);
	});

	it('charges a move by itself, all the way, without the time the game gives to swipe', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [0, 0], seeded(4));
		let asked = 0;
		play(duel, (d) => {
			if (d.ask) asked++;
			else if (!d.throwMove(0)) d.press();
		});
		expect(asked).toBe(0);
		const mine = duel.script.hits.filter((h) => h.entry.actor === 0 && h.entry.category === 'charged');
		expect(mine.length).toBeGreaterThan(0);
		for (const hit of mine) expect(hit.thrown - hit.start).toBe(CHARGE_MS);
	});

	it('goes on once the player has decided on a shield, and does not wait longer than the game', () => {
		const chargedFor = (after: number) => {
			const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [2, 0], seeded(6));
			play(duel, (d) => {
				if (d.ask && d.ms >= d.ask.start + after) d.answerShield(false);
				else if (!d.ask) d.press();
			});
			const { thrown, start, impact } = duel.script.hits.find((h) => h.entry.category === 'charged')!;
			expect(impact - thrown).toBe(ATTACK.hit);
			return thrown - start;
		};
		// a beat, the attack is announced, the shield is offered, and the first tick half a second after the answer
		expect(chargedFor(0)).toBe(2500);
		// on the first tick half a second after the answer
		expect(chargedFor(3100)).toBe(4000);
		expect(chargedFor(Infinity)).toBe(BEAT_MS + MINIGAME_MS);
	});

	it('has everything happen on a tick of half a second, whenever the player acts', () => {
		slots.slice(0, 24).forEach((mine, i) => {
			const duel = new Duel(ctx, [[mine], [slots[(i * 7 + 3) % slots.length]]], [1, 1], seeded(i));
			const random = seeded(i + 100);
			play(duel, (d) => random() < 0.12 && keen(d));
			expectOnTicks(duel.script, mine.speciesId);
		});
	});

	it('begins a Charged Move at the next tick after it is called, so a turn after its energy at the soonest', () => {
		const [mine, theirs] = [slots[0], slots[1]];
		for (const late of [0, 1, 180, 499]) {
			const duel = new Duel(ctx, [[mine], [theirs]], [0, 0], seeded(7));
			let upAt: number | undefined;
			let calledAt: number | undefined;
			while (calledAt === undefined && !duel.finished) {
				const [{ energy }] = duel.log.entries.at(-1)?.after ?? duel.log.start;
				// it is refused until the energy is really there
				if (upAt === undefined && duel.throwMove(0)) upAt = duel.ms;
				if (upAt !== undefined && duel.ms >= upAt + late) calledAt = duel.ms;
				if (upAt === undefined) {
					expect(energy).toBeLessThan(100);
					duel.press();
					duel.release();
				}
				duel.tick(1);
			}
			while (!duel.script.hits.some((h) => h.entry.actor === 0 && h.entry.category === 'charged')) duel.tick(1);
			const { hits } = duel.script;
			const thrown = hits.findIndex((h) => h.entry.actor === 0 && h.entry.category === 'charged');
			const paid = hits.slice(0, thrown).findLast((h) => h.entry.actor === 0)!;
			expect(hits[thrown].start - paid.impact).toBeGreaterThanOrEqual(TURN_MS);
			expect((hits[thrown].start - INTRO_MS) % TURN_MS).toBe(0);
		}
	});

	it('begins it on the very next tick when nothing else is on', () => {
		let checked = 0;
		for (const at of [1, 250, 499]) {
			const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [0, 0], seeded(8));
			const cost = Math.max(...ctxCosts(slots[0]));
			const energy = () => (duel.log.entries.at(-1)?.after ?? duel.log.start)[0].energy;
			while (energy() < cost) {
				duel.press();
				duel.release();
				duel.tick(1);
			}
			// two turns later nothing of theirs is on: they stand there, with the energy for it
			const tick = INTRO_MS + Math.ceil((duel.ms + 1000 - INTRO_MS) / TURN_MS) * TURN_MS;
			while (duel.ms < tick + at) duel.tick(1);
			if (duel.script.pauses.length > 0) continue;
			expect(duel.throwMove(0)).toBe(true);
			for (let ms = 0; ms < 1200; ms++) duel.tick(1);
			const mine = duel.script.hits.find((h) => h.entry.actor === 0 && h.entry.category === 'charged');
			expect(mine?.start).toBe(tick + TURN_MS);
			checked++;
		}
		expect(checked).toBe(3);
	});

	it('begins it in the turn its energy is there for, also with a finger that stays on the field', () => {
		let [checked, gaveWay] = [0, 0];
		slots.slice(0, 40).forEach((mine, i) => {
			const [cost] = ctxCosts(mine);
			const theirs = slots[(i * 7 + 3) % slots.length];
			/** How many turns after the one that brought the energy the move came, tapped so much later, by itself or by hand. */
			const waited = (late: number, auto: boolean) => {
				const duel = new Duel(ctx, [[mine], [theirs]], [0, 0], seeded(i));
				duel.auto = auto;
				const energy = () => (duel.log.entries.at(-1)?.after ?? duel.log.start)[0].energy;
				if (!auto) duel.press();
				while (energy() < cost && !duel.finished) duel.tick(1);
				const paid = duel.log.entries.at(-1)!;
				const upAt = duel.ms;
				// a Charged Move of theirs in between is another matter
				if (duel.finished || paid.actor !== 0 || paid.category !== 'fast') return undefined;
				while (duel.ms < upAt + late) duel.tick(1);
				if (!duel.throwMove(0)) return undefined;
				while (!duel.finished && !duel.log.entries.some((e) => e.actor === 0 && e.category === 'charged')) duel.tick(1);
				const entries = moves(duel.log.entries);
				const thrown = entries.find((e) => e.actor === 0 && e.category === 'charged');
				// nor does anyone act in the turn after one of theirs
				if (!thrown || entries.find((e) => e.category === 'charged') !== thrown) return undefined;
				// nothing of the one that gave way counts
				expect(entries.filter((e) => e.actor === 0 && e.category === 'fast' && e.turn >= thrown.turn)).toEqual([]);
				const rest = duel.script.hits.filter((h) => h.halted && h.impact === Infinity && h.entry.actor === 0);
				gaveWay += rest.length;
				for (const { entry, halted } of rest) {
					expect(entry.startTurn).toBe(thrown.turn);
					expect(halted!.at - halted!.start).toBe(TURN_MS);
				}
				return thrown.turn - paid.turn;
			};
			for (const auto of [true, false]) {
				for (const late of [0, 1, 250, 498]) {
					const turns = waited(late, auto);
					if (turns === undefined) continue;
					expect(turns, `${mine.speciesId} ${late}`).toBe(1);
					checked++;
				}
				// a turn later the next Fast Move is on for good
				const turns = waited(501, auto);
				if (turns !== undefined) expect(turns).toBe(1 + ctx.moves[mine.moveset[0]].turns);
			}
		});
		expect(checked).toBeGreaterThan(40);
		expect(gaveWay).toBeGreaterThan(40);
	});

	it('says that an attack comes before it offers a shield, and takes no tap for an answer that was meant for the field', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [2, 0], seeded(6));
		let early = 0;
		let answered: number | undefined;
		play(duel, (d) => {
			// a finger that goes on tapping where “Not now” appears
			if (d.ask && d.shielding === undefined && answered === undefined) {
				d.answerShield(false);
				if (d.shielding === undefined) early++;
				else answered = d.ms - d.ask.start;
			} else if (!d.ask) d.press();
		});
		expect(early).toBeGreaterThan(0);
		expect(answered).toBeGreaterThanOrEqual(BEAT_MS + WARNING_MS + SETTLE_MS);
		expect(answered).toBeLessThan(BEAT_MS + WARNING_MS + SETTLE_MS + 100);
	});

	it('never cuts a Fast Move off: it stands still for the beat before the opponent charges', () => {
		let checked = 0;
		slots.slice(0, 16).forEach((mine, i) => {
			const duel = new Duel(ctx, [[mine], [slots[(i * 7 + 3) % slots.length]]], [2, 0], seeded(i));
			let going: number | undefined;
			play(
				duel,
				(d) => {
					if (d.ask) d.answerShield(false);
					else d.press();
					const { ms } = d;
					going = d.script.hits.find((h) => h.entry.actor === 0 && !h.halted && h.start < ms && ms < h.impact)?.entry
						.startTurn;
				},
				(d) => {
					// the first frame of the beat
					if (d.ask?.kind !== 'shield' || d.ms - d.ask.start >= FRAME || going === undefined) return;
					const { start } = d.ask;
					const mineNow = d.script.hits.find((h) => h.entry.startTurn === going && h.entry.actor === 0 && h.halted);
					expect(mineNow?.halted?.at).toBe(start);
					checked++;
				}
			);
		});
		expect(checked).toBeGreaterThan(5);
	});

	it('attacks by itself when it is told to, just as with a finger that is always on the field', () => {
		const logOf = (auto: boolean) => {
			const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [1, 1], seeded(9));
			duel.auto = auto;
			if (!auto) duel.press();
			play(duel, (d) => {
				if (d.ask) d.answerShield(true);
				else if (!d.throwMove(0) && !auto) d.press();
			});
			return duel;
		};
		const [byItself, byHand] = [logOf(true), logOf(false)];
		expect(byItself.log).toEqual(byHand.log);
		expect(byItself.idleTurns).toBe(0);
		// …and stops when it is told to stop
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [1, 1], seeded(9));
		play(duel, () => undefined);
		expect(moves(duel.log.entries).some((e) => e.actor === 0)).toBe(false);
	});

	it('does not take back a decision on a shield', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [2, 0], seeded(6));
		play(duel, (d) => {
			if (d.ask) {
				d.answerShield(true);
				d.answerShield(false);
			} else d.press();
		});
		expect(moves(duel.log.entries).find((e) => e.actor === 1 && e.category === 'charged')?.shielded).toBe(true);
	});
	it('can only throw what there is energy for, once', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [1, 1], seeded(5));
		expect(duel.throwMove(0)).toBe(false);
		expect(duel.throwMove(7)).toBe(false);
		play(duel, keen);
		for (const e of duel.log.entries) for (const side of e.after) expect(side.energy).toBeGreaterThanOrEqual(0);
	});

	it('shows the button that was pressed as waiting until its move begins, and takes a second tap for the same press', () => {
		for (const slot of [0, 1]) {
			const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [0, 0], seeded(7));
			const thrown = () => duel.script.hits.filter((h) => h.entry.actor === 0 && h.entry.category === 'charged');
			expect(duel.throwMove(slot)).toBe(false);
			expect(duel.pressed).toBeUndefined();
			// with the energy for two of them, to see that only one is used
			const energy = () => (duel.log.entries.at(-1)?.after ?? duel.log.start)[0].energy;
			while (energy() < Math.min(100, ctxCosts(slots[0])[slot] * 2) && !duel.ask) {
				duel.press();
				duel.tick(FRAME);
			}
			duel.release();
			while (duel.ask || !duel.canThrow) duel.tick(FRAME);
			expect(duel.throwMove(slot)).toBe(true);
			const at = duel.ms;
			while (thrown().length === 0) {
				expect(duel.pressed).toEqual({ slot, at, waiting: true });
				duel.tick(FRAME);
				if (thrown().length === 0) expect(duel.throwMove(slot)).toBe(true);
			}
			expect(duel.pressed).toEqual({ slot, at, waiting: false });
			while (duel.ms < thrown()[0].end + 4 * TURN_MS && !duel.over) duel.tick(FRAME);
			expect(thrown().length).toBe(1);
		}
	});

	it('does not tell what comes of a move until the player has decided on a shield', () => {
		const duel = new Duel(ctx, [[slots[0]], [slots[1]]], [2, 0], seeded(6));
		let asked = 0;
		play(duel, (d) => {
			if (d.ask?.kind === 'shield') {
				asked++;
				expect(d.script.hits.at(-1)?.hidden).toBe(true);
				if (d.ms > d.ask.start + 500) d.answerShield(true);
			} else if (!d.ask) d.press();
		});
		expect(asked).toBeGreaterThan(0);
		expect(duel.script.hits.some((h) => h.hidden)).toBe(false);
		expect(moves(duel.log.entries).filter((e) => e.shielded && e.actor === 1).length).toBeGreaterThan(0);
	});
});
