import { describe, expect, it } from 'vitest';

import { type BattleLog, type MoveEntry, type SideState, SWITCH_TIME, type SwitchEntry } from '../pvp-sim/battle';
import {
	ATTACK,
	buildScript,
	CHARGE_MS,
	COME_OUT_MS,
	FAINT_MS,
	fallAt,
	fastAt,
	INTRO_MS,
	momentOf,
	sceneAt,
	seenAt,
	SHIELD_LEAD,
	sidesAt,
	switchWaitAt,
	TURN_MS,
	turnAt,
	turnStart,
} from './script';

const side = (over: Partial<SideState> = {}): SideState => ({
	slot: 0,
	team: [over.hp ?? 100],
	hp: 100,
	energy: 0,
	shields: 1,
	buffs: [0, 0],
	formId: 'a',
	...over,
});

const entry = (over: Partial<MoveEntry>): MoveEntry => ({
	startTurn: 1,
	turn: 1,
	actor: 0,
	moveId: 'M',
	category: 'fast',
	type: 'water',
	damage: 5,
	shielded: false,
	after: [side(), side()],
	...over,
});

/** A Fast Move, a shielded Charged Move, another Fast Move, and a Charged Move that finishes the second side. */
const log: BattleLog = {
	start: [side(), side({ formId: 'b' })],
	entries: [
		entry({ turn: 2, after: [side({ energy: 40 }), side({ hp: 95, formId: 'b' })] }),
		entry({
			startTurn: 3,
			turn: 3,
			category: 'charged',
			shielded: true,
			damage: 1,
			after: [side({ energy: 5 }), side({ hp: 94, shields: 0, formId: 'c' })],
		}),
		entry({ startTurn: 4, turn: 5, after: [side({ energy: 45 }), side({ hp: 89, shields: 0, formId: 'c' })] }),
		entry({
			startTurn: 6,
			turn: 6,
			category: 'charged',
			damage: 89,
			after: [side({ energy: 10, buffs: [1, 0] }), side({ hp: 0, shields: 0, formId: 'c' })],
		}),
	],
	turns: 6,
};
const script = buildScript(log);

describe('buildScript', () => {
	it('stops the clock of the battle for the scene of each Charged Move', () => {
		const [theirs, ours] = [script.hits[1], script.hits[3]];
		// ours is charged for as long as the game gives for it
		expect(ours.thrown - ours.start).toBe(CHARGE_MS);
		for (const hit of [theirs, ours]) {
			expect(hit.impact - hit.thrown).toBe(ATTACK.hit);
			expect(hit.end - hit.thrown).toBe(ATTACK.back);
			expect(hit.back).toBe(hit.end);
		}
		// called in turns 3 and 6: they begin as those end
		expect(theirs.start).toBe(INTRO_MS + 3 * TURN_MS);
		// …and the turn in which nobody attacks is over with the scene
		expect(ours.start).toBe(INTRO_MS + 6 * TURN_MS + (theirs.end - theirs.start) - TURN_MS);
	});

	it('gives the energy with the damage, and a turn before it can be used', () => {
		const [fast, charged] = script.hits;
		expect(sidesAt(script, log, fast.impact)[0].energy).toBe(0);
		expect(sidesAt(script, log, fast.impact + 200)[0].energy).toBe(40);
		expect(charged.start - fast.impact).toBe(TURN_MS);
	});

	it('has the opponent charge for as long as the player takes to decide on a shield', () => {
		const usual = script.hits[1].thrown - script.hits[1].start;
		const slow = buildScript(log, { 1: usual + 2000 });
		expect(slow.hits[1].start).toBe(script.hits[1].start);
		expect(slow.hits[1].impact).toBe(script.hits[1].impact + 2000);
		expect(slow.duration).toBe(script.duration + 2000);
		expect(turnAt(slow, log, slow.duration)).toBe(log.turns);
	});
	it('never starts a Fast Move during the scene of a Charged one', () => {
		const tight = buildScript({
			...log,
			entries: [log.entries[1], entry({ startTurn: 3, turn: 3, after: log.entries[1].after })],
		});
		const [charged, fast] = tight.hits;
		// it is seen to come once the field is back, and lands as the scene ends
		expect(fast.start).toBe(charged.back);
		expect(fast.impact).toBe(charged.end);
	});

	it('leaves the field in sight for a tick before the opponent charges, while what was going on comes to rest', () => {
		const theirs = { ...log.entries[1], actor: 1 } as const;
		const tight = buildScript({ ...log, entries: [theirs, entry({ startTurn: 3, turn: 3, after: theirs.after })] });
		const [charged, fast] = tight.hits;
		expect(charged.prepared - charged.start).toBe(TURN_MS);
		// the player's own is what they have just asked for
		expect(script.hits[3].prepared).toBe(script.hits[3].start);
		// it stands still where the clock stopped, and fades from there
		expect(fast.halted).toEqual({ start: charged.start - TURN_MS, impact: charged.start, at: charged.start });
		expect(fastAt(fast, charged.start - 1)).toMatchObject({ now: charged.start - 1, weight: 1, halted: true });
		expect(fastAt(fast, charged.start + 100)?.now).toBe(charged.start);
		expect(fastAt(fast, charged.start + 100)?.weight).toBeLessThan(1);
		expect(fastAt(fast, charged.prepared)).toBeUndefined();
		// …and is a Fast Move like any other when it goes on
		expect(fastAt(fast, fast.start + 10)).toMatchObject({ weight: 1, halted: false });
	});

	it('lets only the side that lost fall, after the blow and before the result', () => {
		expect(script.faints.map((f) => f.side)).toEqual([1]);
		const [{ at }] = script.faints;
		expect(at).toBeGreaterThan(script.hits[3].impact);
		expect(script.result).toBeGreaterThan(at);
		expect(fallAt(script, 1, at - 1)).toBeUndefined();
		expect(fallAt(script, 1, script.duration)).toBe(at);
		expect(fallAt(script, 0, script.duration)).toBeUndefined();
		expect(script.duration).toBeGreaterThan(script.result);
	});

	it('knows what a Charged Move did to the stats, but not of one that fainted', () => {
		expect(script.hits.map(({ stats }) => stats)).toEqual([[], [], [], [{ side: 0, stat: 'attack', by: 1 }]]);
		const both = entry({ category: 'charged', after: [side({ buffs: [0, 1] }), side({ buffs: [0, -2] })] });
		expect(buildScript({ start: [side(), side()], entries: [both], turns: 1 }).hits[0].stats).toEqual([
			{ side: 0, stat: 'defense', by: 1 },
			{ side: 1, stat: 'defense', by: -2 },
		]);
		const last = entry({ category: 'charged', after: [side(), side({ hp: 0, buffs: [-1, -1] })] });
		expect(buildScript({ start: [side(), side()], entries: [last], turns: 1 }).hits[0].stats).toEqual([]);
	});

	it('leaves time to read that before the next Charged Move, on the tick, without making the battle longer', () => {
		const thrown = (buffs: [number, number]): BattleLog => ({
			start: [side(), side()],
			entries: [
				entry({ category: 'charged', after: [side({ buffs }), side({ hp: 80 })] }),
				entry({ category: 'charged', actor: 1, after: [side({ buffs, hp: 80 }), side({ hp: 80 })] }),
			],
			turns: 1,
		});
		const [plain, told] = [thrown([0, 0]), thrown([1, 0])].map((log) => ({ log, script: buildScript(log) }));
		const [first, second] = told.script.hits;
		expect(second.start - first.back).toBe(3 * TURN_MS);
		expect(second.start % TURN_MS).toBe(0);
		expect(plain.script.hits[1].start).toBe(plain.script.hits[0].back);
		const lengths = [plain, told].map(({ log, script }) => turnAt(script, log, script.duration));
		expect(lengths[0]).toBe(lengths[1]);
	});

	it('has room for a battle in which nothing happens', () => {
		const empty = buildScript({ start: log.start, entries: [], turns: 0 });
		expect(empty.result).toBe(INTRO_MS);
		expect(sidesAt(empty, { ...log, entries: [] }, empty.duration)).toEqual(log.start);
	});
});

describe('momentOf', () => {
	it('is the first moment at which that many turns have passed', () => {
		for (let turns = 0; turns <= log.turns; turns++) {
			const ms = momentOf(script, turns);
			expect(turnAt(script, log, ms)).toBe(turns);
			expect(ms === INTRO_MS || turnAt(script, log, ms - 1) < turns).toBe(true);
		}
		// a Charged Move called in the last of them is still to come
		expect(momentOf(script, 3)).toBe(script.hits[1].start);
		expect(momentOf(script, 4)).toBe(script.hits[1].end);
	});
});

describe('turnAt', () => {
	it('counts the turns, and stands still while a Charged Move plays', () => {
		expect(turnAt(script, log, 0)).toBe(0);
		expect(turnAt(script, log, INTRO_MS + 2 * TURN_MS)).toBe(2);
		const { start, end } = script.hits[1];
		expect(turnAt(script, log, start)).toBe(3);
		expect(turnAt(script, log, (start + end) / 2)).toBe(3);
		// the turn in which nobody attacks passes while the scene is still on
		expect(turnAt(script, log, end - TURN_MS)).toBe(3);
		expect(turnAt(script, log, end)).toBe(4);
		expect(turnAt(script, log, script.duration)).toBe(log.turns);
	});
});

describe('sidesAt', () => {
	it('starts as the battle starts and ends as it ends', () => {
		expect(sidesAt(script, log, 0)).toEqual(log.start);
		expect(sidesAt(script, log, script.duration)).toEqual(log.entries[3].after);
	});

	it('takes the energy of a Charged Move when it is called, and the HP when it hits', () => {
		const { start, impact } = script.hits[1];
		const before = sidesAt(script, log, impact - 1);
		expect(before[0].energy).toBe(5);
		expect(before[1].hp).toBe(95);
		expect(sidesAt(script, log, start)[0].energy).toBe(40);
		expect(sidesAt(script, log, impact + 1000)[1].hp).toBe(94);
	});

	it('uses the shield just before the hit, and changes form with it', () => {
		const { impact } = script.hits[1];
		expect(sidesAt(script, log, impact - SHIELD_LEAD - 1)[1].shields).toBe(1);
		expect(sidesAt(script, log, impact - SHIELD_LEAD)[1]).toMatchObject({ shields: 0, formId: 'b' });
		expect(sidesAt(script, log, impact)[1].formId).toBe('c');
	});

	it('only ever takes HP away', () => {
		let last = 100;
		for (let ms = 0; ms <= script.duration; ms += 20) {
			const { hp } = sidesAt(script, log, ms)[1];
			expect(hp).toBeLessThanOrEqual(last + 1e-9);
			expect(hp).toBeGreaterThanOrEqual(-1e-9);
			last = hp;
		}
	});
});

describe('sceneAt', () => {
	it('is the Charged Move that is on, and nothing between them', () => {
		expect(sceneAt(script, script.hits[0].impact - 1)).toBeUndefined();
		expect(sceneAt(script, script.hits[1].impact)).toBe(script.hits[1]);
		expect(sceneAt(script, script.hits[1].end)).toBeUndefined();
	});
});

describe('a battle of teams', () => {
	const change = (over: Partial<SwitchEntry>): SwitchEntry => ({
		category: 'switch',
		turn: 1,
		actor: 0,
		slot: 1,
		fainted: false,
		after: [side(), side()],
		...over,
	});
	const mine = (over: Partial<SideState> = {}) => side({ team: [100, 80], ...over });
	const second = { slot: 1, hp: 80, formId: 'z' };
	/** The first side is hit, switches on turn 2 (and is hit again), and throws the move that finishes the other one's first. */
	const teams: BattleLog = {
		start: [mine({ energy: 60 }), mine()],
		entries: [
			entry({ actor: 1, turn: 1, after: [mine({ energy: 60, hp: 90, team: [90, 80] }), mine({ energy: 10 })] }),
			change({ turn: 2, after: [mine({ ...second, team: [90, 80] }), mine({ energy: 10 })] }),
			entry({
				actor: 1,
				startTurn: 2,
				turn: 2,
				after: [mine({ ...second, hp: 70, team: [90, 70] }), mine({ energy: 20 })],
			}),
			entry({
				startTurn: 3,
				turn: 3,
				category: 'charged',
				counts: 10000,
				after: [mine({ ...second, hp: 70, team: [90, 70] }), mine({ hp: 0, team: [0, 80] })],
			}),
			// it is picked after the quiet turn, in half a second, and comes in in the turn after that
			change({
				actor: 1,
				turn: 4,
				fainted: true,
				counts: 500,
				after: [mine({ ...second, hp: 70, team: [90, 70] }), mine({ ...second, team: [0, 80] })],
			}),
		],
		turns: 6,
	};
	const show = buildScript(teams);
	const [quick, forced] = show.swaps;

	it('switches within the turn it costs, before the hit of that turn lands', () => {
		expect(quick.start).toBe(turnStart(2, 0));
		expect(quick.end).toBeLessThanOrEqual(turnStart(3, 0));
		expect(quick.shown).toBeLessThan(show.hits[1].impact);
		expect(sidesAt(show, teams, quick.shown - 1)[0]).toMatchObject({ slot: 0, formId: 'a' });
		expect(sidesAt(show, teams, quick.shown)[0]).toMatchObject({ slot: 1, hp: 80, energy: 0, formId: 'z' });
		expect(sidesAt(show, teams, show.hits[1].impact + 1000)[0]).toMatchObject({ slot: 1, hp: 70, team: [90, 70] });
	});

	it('stands still from a faint until the next one is out', () => {
		const fall = show.faints[0].at;
		expect(forced.start).toBeGreaterThanOrEqual(fall + FAINT_MS);
		expect(forced.end).toBe(forced.start + COME_OUT_MS);
		expect(turnAt(show, teams, forced.start)).toBe(4);
		// the turn it comes in passes as it comes out
		expect(turnAt(show, teams, forced.end - TURN_MS)).toBe(4);
		expect(turnAt(show, teams, forced.end)).toBe(5);
		expect(fallAt(show, 1, forced.start - 1)).toBe(fall);
		expect(fallAt(show, 1, forced.start)).toBeUndefined();
	});

	it('waits for as long as a player takes to pick the next one', () => {
		const slow = buildScript(teams, { 4: 5000 });
		expect(slow.swaps[1].start).toBe(slow.fallen + 5000);
		expect(slow.duration - show.duration).toBe(slow.swaps[1].start - forced.start);
	});

	it('counts for the next switch what the battle counts: not what is only there to be seen', () => {
		expect(switchWaitAt(show, 0, quick.start - 1)).toBe(0);
		expect(switchWaitAt(show, 0, quick.start)).toBe(1);
		const thrown = show.hits.find((h) => h.entry.category === 'charged')!;
		const left = (ms: number) => switchWaitAt(show, 0, ms) * SWITCH_TIME;
		expect(left(thrown.start)).toBeCloseTo(45000 - 2 * TURN_MS, 6);
		// what is seen of a Charged Move takes less time than in the game, but costs as much of the wait
		const [[from, to]] = show.pauses;
		expect(to - from).toBeLessThan(10000);
		expect(left((from + to) / 2)).toBeCloseTo(44000 - 5000, 6);
		expect(left(to)).toBeCloseTo(44000 - 10000, 6);
		// the quiet turn after it…
		expect(left(show.faints[0].at)).toBeCloseTo(34000 - TURN_MS, 6);
		// …then one falls, and the clock stands still for that
		expect(left(show.fallen)).toBeCloseTo(33500, 6);
		// the next is picked in half a second
		expect(left(forced.start)).toBeCloseTo(33000, 6);
		// and comes out: that is only a turn, however long it is seen
		expect(left(forced.end - TURN_MS)).toBeCloseTo(33000, 6);
		expect(left(forced.end)).toBeCloseTo(32500, 6);
		// who takes longer to pick has less to wait afterwards
		const entries = teams.entries.map((e, i) => (i === 4 ? { ...e, counts: 5000 } : e));
		const slow = buildScript({ ...teams, entries });
		expect(slow.swaps[1].start).toBe(slow.fallen + 5000);
		expect(switchWaitAt(slow, 0, slow.swaps[1].end) * SWITCH_TIME).toBeCloseTo(32500 - 4500, 6);
		expect(switchWaitAt(show, 1, show.duration)).toBe(0);
	});

	it('brings both out together when both fainted', () => {
		const after = teams.entries[4].after;
		const last = teams.entries.slice(0, 4);
		const both = buildScript({
			...teams,
			entries: [
				...last,
				change({ turn: 4, fainted: true, counts: 500, after }),
				change({ actor: 1, turn: 4, fainted: true, counts: 500, after }),
			],
		});
		const [, a, b] = both.swaps;
		expect([a.start, a.end]).toEqual([b.start, b.end]);
		expect(both.shift).toBe(show.shift);
	});

	it('has a Charged Move called in the turn of a switch wait for the new one', () => {
		const thrown = entry({ actor: 1, startTurn: 2, turn: 2, category: 'charged', after: teams.entries[1].after });
		const { hits, swaps, shift } = buildScript({ ...teams, entries: [...teams.entries.slice(0, 2), thrown], turns: 3 });
		expect(hits[1].start).toBe(swaps[0].end);
		expect(shift).toBe(hits[1].end - TURN_MS - turnStart(3, 0));
	});

	it('has both attack again as soon as the field is back, and shows a switch in the quiet turn there', () => {
		const after = teams.entries[2].after;
		const thrown = entry({ actor: 1, startTurn: 3, turn: 3, category: 'charged', after });
		const next = (turn: number) => entry({ actor: 1, startTurn: turn, turn, after });
		const at = (...entries: BattleLog['entries']) => buildScript({ ...teams, entries: [thrown, ...entries], turns: 7 });
		const [scene, fast] = at(next(5)).hits;
		expect(fast.start).toBe(scene.back);
		expect(fast.impact).toBe(scene.back + TURN_MS);
		// a switch there takes a turn to see, and what comes after it waits for that
		const switched = at(change({ turn: 4, after }), next(5));
		expect(switched.swaps[0].start).toBe(scene.back);
		expect(switched.hits[1].start).toBe(switched.swaps[0].end);
	});

	it('knows who has been seen', () => {
		expect([...seenAt(show, 0, quick.shown - 1)]).toEqual([0]);
		expect([...seenAt(show, 0, quick.shown)]).toEqual([0, 1]);
		expect([...seenAt(show, 1, forced.shown - 1)]).toEqual([0]);
		expect([...seenAt(show, 1, show.duration)]).toEqual([0, 1]);
	});
});
