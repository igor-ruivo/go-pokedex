import { type BattleLog, type MoveEntry, type SideState, SWITCH_TIME, type SwitchEntry } from '../pvp-sim/battle';
import { AFTER_MS, BREAK_MS, changesOf, type FormChange, isReflex, isThrown } from './forms';

/**
 * A simulated battle as something to watch: every move gets its place on a clock in milliseconds. The battle runs in real time
 * (half a second a turn) and stops for the scene of each Charged Move, as in the game. Everything that happens in it, whether it is
 * simulated or played, happens on a tick of that half a second (see `onTick`): moves start and land, scenes begin and end. Everything on screen is a function of
 * one moment of this clock, so playing, pausing and dragging the timeline all show the same thing.
 */

export const TURN_MS = 500;
/** The first tick of the battle's clock that isn't before a moment. */
export const onTick = (ms: number) => Math.ceil(ms / TURN_MS) * TURN_MS;
/*
 * The times of the game, from its own settings (`COMBAT_SETTINGS` in the game master, December 2026): a turn takes half a second,
 * charging and deciding on a shield seven, a Pokémon that comes out three turns, and what a hit was like is told for five.
 */
export const MINIGAME_MS = 7000;
export const COME_OUT_MS = 3 * TURN_MS;
export const FLYOUT_MS = 5 * TURN_MS;
/**
 * The opponent does not charge a move out of nowhere: the field stands still for a tick first, and what was going on comes to rest.
 * It is only seen, like the rest of the scene: the battle's own clock is stopped already.
 */
export const BEAT_MS = TURN_MS;
/**
 * How long the player's own move takes to charge: two seconds for the bar to fill, and a moment to see that it is full. In the game that
 * is seven seconds too, to swipe in: here there is nothing to do.
 */
export const CHARGE_MS = 6 * TURN_MS;
/** How long it is told what became of the Attack and Defense of either side, and the least of it before the next Charged Move. */
export const STATS_MS = 4 * TURN_MS;
const STATS_LEAST = 3 * TURN_MS;
/** How long it is only said which move the opponent uses, before a shield is offered: time to stop tapping the field. */
export const WARNING_MS = 2 * TURN_MS;
/** How long what is asked takes to appear. A tap in that time was meant for what was there before, and does not count. */
export const SETTLE_MS = 300;
/** Three, two, one… */
export const COUNTDOWN_MS = 3000;
/** Both Pokémon come out of their Poké Balls, and the count runs down, before the first turn. */
export const INTRO_MS = COME_OUT_MS + COUNTDOWN_MS;
/** How long the opponent takes to charge a move when there is nothing to ask the player: a guess, the settings do not say. */
const UNASKED_MS = 3000;
/** The scene of a Charged Move from the moment it is thrown: it is seen to arrive, hits, and is over: both are back in sight. */
export const ATTACK = { arrive: 500, hit: 1500, back: 3000 } as const;
/**
 * Nobody attacks in the turn after a Charged Move: that is a rule of the battle. It passes while the scene is still on, so that both
 * go on as soon as the field is back instead of standing there for a turn.
 */
const QUIET_MS = TURN_MS;
/** What Cramorant fires back at whoever hits it: it draws back, and what it had in its beak flies over and hits. */
const REFLEX = { throw: 500, hit: 1000, back: 1500 } as const;
/** How long before the end of that scene the player's Charged Moves are there again, for the first turn after it. */
export const CALL_MS = 2 * TURN_MS;
/** How long before it is hit a Protect Shield goes up. */
export const SHIELD_LEAD = 700;
const FAST_RECOVER_MS = 220;
/** How long a Pokémon takes to step back from a Fast Move that a Charged Move has broken off. */
const REST_MS = 320;
const DRAIN_MS = 260;
/** How fast a disc is seen to fill once the energy is there. */
const FILL_MS = 120;
/** From the finishing blow of a Fast Move to the Pokémon falling, how long the fall takes, and how long the result stays. */
const FAINT_DELAY = TURN_MS;
export const FAINT_MS = 1000;
/** A switch takes the turn it costs; the new one is there after this much of it. It is seen to come out for longer (see scene.ts). */
const SWAP_MS = TURN_MS;
const SWAP_LEAVE_MS = 170;
const OUTRO_MS = 2000;

/** The Attack or Defense of the Pokémon a side has on the field going up or down, by so many stages. */
export interface StatChange {
	side: 0 | 1;
	stat: 'attack' | 'defense';
	by: number;
}
/** What a move does to them. Of one that has just fainted there is nothing to say. */
export const statsOf = (
	after: readonly [SideState, SideState],
	before: readonly [SideState, SideState]
): Array<StatChange> =>
	([0, 1] as const).flatMap((side) =>
		(['attack', 'defense'] as const)
			.map((stat, i) => ({ side, stat, by: after[side].buffs[i] - before[side].buffs[i] }))
			.filter(({ by }) => by !== 0 && after[side].hp > 0)
	);

export interface StageHit {
	entry: MoveEntry;
	start: number;
	/** A Charged Move is seen to be charged from here on. */
	prepared: number;
	/** A Charged Move leaves its user here; until then it is gathered. */
	thrown: number;
	/** When it lands: the damage, and what it changes, are seen from here on. */
	impact: number;
	/** The field is seen again, after the close-ups of a Charged Move. */
	back: number;
	end: number;
	/** The opponent's Charged Move before the player's time to answer it is over: nobody knows yet what comes of it. */
	hidden?: boolean;
	/** The forms either side takes with it. */
	changes: Array<FormChange>;
	/** What it does to the Attack and Defense of either side. */
	stats: Array<StatChange>;
	/** A Fast Move that was on when a Charged Move began: when it had begun and would have landed, and when it was broken off. */
	halted?: Halt | undefined;
}
interface Halt {
	start: number;
	impact: number;
	at: number;
}
/** The last time the battle's clock stopped for a Charged Move: in which turn and when, and the shift until then. */
export interface Stop {
	turn: number;
	at: number;
	shift: number;
}

export interface StageSwap {
	entry: SwitchEntry;
	start: number;
	/** From here on it is the new one that stands there. */
	shown: number;
	end: number;
}

export interface StageScript {
	/** What happens, in the order the battle works it out; and the same by kind. */
	events: Array<StageHit | StageSwap>;
	hits: Array<StageHit>;
	swaps: Array<StageSwap>;
	/** When each Pokémon that faints falls. */
	faints: Array<{ side: 0 | 1; at: number }>;
	/**
	 * The times the battle's own clock stands still: the scenes of the Charged Moves, and waiting for who comes next. The wait for the next
	 * switch goes on in them by as much as the battle has counted for them (`counts`), however long they are seen: ten seconds for a
	 * Charged Move, and nothing for what is only there to be seen, like a Pokémon falling or coming out.
	 */
	pauses: Array<[from: number, to: number, counts: number]>;
	/** When the result is announced. */
	result: number;
	duration: number;

	/** How far the pauses have pushed the battle's own clock. */
	shift: number;
	stopped: Stop | undefined;
	/** When the last scene or switch is over: a Charged Move called in the turn of a switch waits for it. */
	busy: number;
	/** When the field was back in sight after the last scene: nothing of the battle is seen before. */
	resumed: number;
	/** When the last one that fainted is gone, and the next one can be picked. */
	fallen: number;
}

/**
 * When a turn begins. Turns count from 1. What a turn brings, comes as it ends: a Fast Move lands, with its energy, at the end of its
 * last one, and a Charged Move begins at the end of the one it is called in. So the soonest one can begin is a turn after the energy
 * for it is there ("Charged Attacks always begin at the start of the following turn after being triggered",
 * https://pokemongo.com/en/news/pvp-updates2026).
 */
export const turnStart = (turn: number, shift: number) => INTRO_MS + (turn - 1) * TURN_MS + shift;

/** What a Charged Move broke off of a Fast Move that was to end with `turn`; nothing if that began after it. */
export const haltOf = (stopped: Stop | undefined, startTurn: number, turn: number): Halt | undefined =>
	stopped && startTurn <= stopped.turn
		? { start: turnStart(startTurn, stopped.shift), impact: turnStart(turn + 1, stopped.shift), at: stopped.at }
		: undefined;

/** A Fast Move as it is seen at a moment: on its way or just landed, or stepping back from one that was broken off. */
export interface FastMoment {
	start: number;
	impact: number;
	/** The moment of it that is seen, and how much of it: one that was broken off stands still and fades. */
	now: number;
	weight: number;
	halted: boolean;
}
export const fastAt = ({ start, impact, end, halted }: StageHit, ms: number): FastMoment | undefined => {
	if (halted && ms >= halted.start && ms < halted.at + REST_MS) {
		const weight = 1 - Math.max(0, ms - halted.at) / REST_MS;
		return { start: halted.start, impact: halted.impact, now: Math.min(ms, halted.at), weight, halted: true };
	}
	if (ms < start || ms >= Math.max(end, impact + 300)) return undefined;
	return { start, impact, now: ms, weight: 1, halted: false };
};

/**
 * `held` is how long the player took, by the place in the log of what came of it: to decide on a shield, which is how long the
 * opponent charged their move, or to pick the next Pokémon.
 */
export const buildScript = (log: BattleLog, held: Readonly<Record<number, number>> = {}): StageScript => {
	const events: StageScript['events'] = [];
	const hits: Array<StageHit> = [];
	const swaps: Array<StageSwap> = [];
	const faints: StageScript['faints'] = [];
	const pauses: StageScript['pauses'] = [];

	let shift = 0;
	let busy = INTRO_MS;
	/** Until when it is told what became of the stats: the next one to throw a Charged Move waits for that. */
	let told = 0;
	let resumed = INTRO_MS;
	let fallen = 0;
	let stopped: Stop | undefined;
	/** The last turn in which someone threw a Charged Move, and… */
	let threw = -1;
	/** …in which both did. The quiet turn after it passes between the two, so that each has its own time on the clock. */
	let doubled = -1;
	/**
	 * Stops the battle's clock as a turn begins until something has been seen; the last of it may be a turn in which nothing happens. What
	 * it counts for the next switch passes in all of it, or in a part of it.
	 */
	const pause = (turn: number, to: number, counts: number, quiet = 0, part?: readonly [from: number, to: number]) => {
		const from = turnStart(turn, shift);
		// where the quiet turn has passed already, the clock stands a turn later
		const late = turn <= doubled + 1 ? TURN_MS : 0;
		const [begin, end] = [from + late, to - quiet + late];
		const [since, until] = part ?? [begin, end];
		if (since > begin) pauses.push([begin, since, 0]);
		if (until > since) pauses.push([since, until, counts]);
		if (end > until) pauses.push([until, end, 0]);
		shift += to - quiet - from;
		busy = resumed = to;
	};
	/** A shell broken by a Fast Move: the battle waits for it, once everything else that lands in that turn has. */
	let breaking: { turn: number; at: number } | undefined;
	const settle = () => {
		if (!breaking) return;
		const { turn, at } = breaking;
		breaking = undefined;
		if (threw !== turn) stopped = { turn, at, shift };
		pause(turn + 1, at + BREAK_MS, 0, threw === turn ? QUIET_MS : 0);
	};

	let before = log.start;
	log.entries.forEach((entry, i) => {
		if (entry.category !== 'fast' || entry.turn !== breaking?.turn) settle();
		if (entry.category === 'switch') {
			const last = swaps.at(-1);
			let swap: StageSwap;
			if (!entry.fainted) {
				// the quiet turn is the one to switch in for free: then it is seen, once the field is back
				if (turnStart(entry.turn, shift) < resumed) pause(entry.turn, resumed, 0);
				const start = turnStart(entry.turn, shift);
				swap = { entry, start, shown: start + SWAP_LEAVE_MS, end: start + SWAP_MS };
				busy = Math.max(busy, swap.end);
			} else if (last?.entry.fainted && last.entry.turn === entry.turn) {
				// both fainted: the two new ones come out together
				swap = { ...last, entry };
			} else {
				// it is picked once the other one is gone, and the turn it comes in passes as it comes out
				const gone = Math.max(turnStart(entry.turn + 1, shift), fallen);
				const wait = entry.counts ?? 0;
				const start = gone + Math.max(held[i] ?? 0, wait);
				swap = { entry, start, shown: start, end: start + COME_OUT_MS };
				pause(entry.turn + 1, swap.end, wait, QUIET_MS, [gone, start]);
			}
			swaps.push(swap);
			events.push(swap);
		} else {
			let hit: StageHit;
			if (entry.category === 'charged') {
				const due = turnStart(entry.turn + 1, shift);
				const start = Math.max(due, busy, isReflex(entry) ? 0 : told);
				if (isReflex(entry)) {
					// it belongs to the move it answers, and to the same moment of the battle
					const [thrown, impact, back] = [start + REFLEX.throw, start + REFLEX.hit, start + REFLEX.back];
					hit = { entry, start, prepared: start, thrown, impact, back, end: back, changes: [], stats: [] };
				} else {
					const beat = entry.actor === 0 ? 0 : BEAT_MS;
					const thrown = start + (held[i] ?? (entry.actor === 0 ? CHARGE_MS : beat + UNASKED_MS));
					const [impact, back] = [thrown + ATTACK.hit, thrown + ATTACK.back];
					hit = { entry, start, prepared: start + beat, thrown, impact, back, end: back, changes: [], stats: [] };
					// when both throw in a turn, it is the first one that stops the clock
					if (threw === entry.turn) doubled = entry.turn;
					else stopped = { turn: entry.turn, at: due, shift };
					threw = entry.turn;
				}
				pause(entry.turn + 1, hit.back, entry.counts ?? 0, QUIET_MS);
			} else {
				// one that was on when a Charged Move began lands as the field is back
				const impact = Math.max(turnStart(entry.turn + 1, shift), resumed);
				const start = Math.max(Math.min(resumed, impact), turnStart(entry.startTurn, shift));
				const halted = haltOf(stopped, entry.startTurn, entry.turn);
				hit = {
					entry,
					start,
					prepared: start,
					thrown: start,
					impact,
					back: start,
					end: impact + FAST_RECOVER_MS,
					changes: [],
					stats: [],
					halted,
				};
			}
			hit.changes = changesOf(entry, before, hit);
			hit.stats = statsOf(entry.after, before);
			if (entry.category === 'fast') {
				if (hit.changes.length > 0) breaking = { turn: entry.turn, at: hit.impact };
			} else {
				if (hit.stats.length > 0) told = hit.back + STATS_LEAST;
				// what is seen on the field afterwards is seen before the next Charged Move takes the camera away
				if (hit.changes.some(({ begin }) => begin >= hit.back)) busy = hit.back + AFTER_MS;
			}
			hits.push(hit);
			events.push(hit);
			for (const side of [0, 1] as const) {
				if (before[side].hp <= 0 || entry.after[side].hp > 0) continue;
				// from a Charged Move it falls once both are in sight again
				const at = entry.category === 'charged' ? hit.back : hit.impact + FAINT_DELAY;
				faints.push({ side, at });
				fallen = Math.max(fallen, at + FAINT_MS);
			}
			// one that has fainted still fires back, and falls after that
			if (isReflex(entry) && entry.after[entry.actor].hp <= 0) {
				const own = faints.findLast((f) => f.side === entry.actor);
				if (own) own.at = hit.back;
				fallen = Math.max(fallen, hit.back + FAINT_MS);
			}
		}
		before = entry.after;
	});
	settle();

	const result = Math.max(busy, turnStart(log.turns + 1, shift), fallen);
	return {
		events,
		hits,
		swaps,
		faints,
		pauses,
		result,
		duration: result + OUTRO_MS,
		shift,
		stopped,
		busy: Math.max(busy, told),
		resumed,
		fallen,
	};
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** How long a battle is on its own clock, in turns: when both threw in the last one, the second of them is a turn after the first. */
export const lengthOf = ({ entries, turns }: BattleLog): number =>
	Math.max(1, turns + (entries.filter((e) => isThrown(e) && e.turn === turns).length > 1 ? 1 : 0));

/** The battle's own time, in turns, at a moment of the clock: it stands still during the scene of a Charged Move. */
export const turnAt = (script: StageScript, log: BattleLog, ms: number): number => {
	let paused = 0;
	for (const [from, to] of script.pauses) if (from < ms) paused += Math.min(ms, to) - from;
	return Math.max(0, Math.min(lengthOf(log), (ms - INTRO_MS - paused) / TURN_MS));
};

/** The other way round: the moment at which that many turns have passed. A Charged Move called in the last of them is still to come. */
export const momentOf = (script: StageScript, turns: number): number => {
	let ms = turnStart(turns + 1, 0);
	for (const [from, to] of script.pauses) if (from < ms) ms += to - from;
	return ms;
};

/** Both sides as they look at a moment: HP and energy slide to their new value instead of jumping to it. */
export const sidesAt = (script: StageScript, log: BattleLog, ms: number): [SideState, SideState] => {
	const sides = log.start.map((s) => ({ ...s, buffs: [...s.buffs] })) as [SideState, SideState];
	let before = log.start;
	for (const event of script.events) {
		const { after, actor, category } = event.entry;
		if ('shown' in event) {
			if (ms >= event.shown) sides[actor] = { ...after[actor] };
		} else if (ms >= event.start) {
			const charged = category === 'charged';
			const landed = ms >= event.impact;
			for (const i of [0, 1] as const) {
				sides[i].hp += (after[i].hp - before[i].hp) * clamp01((ms - event.impact) / DRAIN_MS);
				// a Charged Move is paid for when it begins; a Fast Move's energy comes with its damage
				const paid = clamp01(
					charged ? (ms - (i === actor ? event.start : event.impact)) / DRAIN_MS : (ms - event.impact) / FILL_MS
				);
				sides[i].energy += (after[i].energy - before[i].energy) * paid;
				if (charged ? ms >= event.impact - SHIELD_LEAD : landed) sides[i].shields = after[i].shields;
				if (landed) {
					sides[i].buffs = after[i].buffs;
					sides[i].team = after[i].team;
				}
			}
			for (const { side, at, to } of event.changes) if (ms >= at) sides[side].formId = to;
		}
		before = after;
	}
	return sides;
};

/** The last time a side sent in another Pokémon, as of a moment. */
export const swapAt = (script: StageScript, side: 0 | 1, ms: number): StageSwap | undefined =>
	script.swaps.findLast((s) => s.entry.actor === side && s.start <= ms);

/** How much of the wait for its next switch a side has left at a moment, from 1 to 0. It goes on whatever the battle stands still for. */
export const switchWaitAt = (script: StageScript, side: 0 | 1, ms: number): number => {
	const last = script.swaps.findLast((s) => s.entry.actor === side && !s.entry.fainted && s.start <= ms);
	if (!last) return 0;
	let passed = ms - last.start;
	for (const [from, to, counts] of script.pauses) {
		// not what the switch itself waited for
		if (to <= last.end || from >= ms) continue;
		const seen = Math.min(ms, to) - from;
		// of one that is still on, nobody knows yet how long it will be
		passed += (to === Infinity ? Math.min(seen, counts) : (counts * seen) / (to - from)) - seen;
	}
	return clamp01(1 - passed / SWITCH_TIME);
};

/** When the Pokémon a side has on the field fell, if it has. */
export const fallAt = (script: StageScript, side: 0 | 1, ms: number): number | undefined => {
	const fall = script.faints.findLast((f) => f.side === side && f.at <= ms);
	return fall && fall.at > (swapAt(script, side, ms)?.start ?? 0) ? fall.at : undefined;
};

/** Which Pokémon of a side have been on the field so far, by their place in the team. */
export const seenAt = (script: StageScript, side: 0 | 1, ms: number): Set<number> =>
	new Set([0, ...script.swaps.filter((s) => s.entry.actor === side && s.shown <= ms).map((s) => s.entry.slot)]);

/** The scene of a Charged Move that is on at a moment, if any. What is fired back is seen from afar, on the field. */
export const sceneAt = (script: StageScript, ms: number): StageHit | undefined =>
	script.hits.find((h) => isThrown(h.entry) && ms >= h.start && ms < h.end);

/** The change of form a Pokémon is going through at a moment. */
export const changeAt = (script: StageScript, side: 0 | 1, slot: number, ms: number): FormChange | undefined => {
	for (const { changes } of script.hits) {
		for (const c of changes) if (c.side === side && c.slot === slot && ms >= c.begin && ms < c.end) return c;
	}
	return undefined;
};

/** The last form a Pokémon of a side was seen in, by its place in the team. */
export const lastFormAt = (script: StageScript, side: 0 | 1, slot: number, ms: number): string | undefined =>
	script.events.findLast(({ start, entry }) => start <= ms && entry.after[side].slot === slot)?.entry.after[side]
		.formId;
