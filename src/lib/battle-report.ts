import type { Winner } from './battle-sim';
import { isThrown, turnedBetween, type Turning } from './battle-stage/forms';
import { lengthOf } from './battle-stage/script';
import type { BattleLog, BattleLogEntry, SideState } from './pvp-sim/battle';

/**
 * A finished battle, told for the report under it: who was on the field and how their HP went, turn by turn, what each Pokémon
 * did, and how close it was. It only reads the log. Times are the battle's own clock, in turns that have passed since it began.
 */

/** How things stood from a moment on, and what brought it about. */
export interface Frame {
	at: number;
	sides: readonly [SideState, SideState];
	/** Nothing brought about the first one. */
	entry?: BattleLogEntry;
}

/** One Pokémon's time on the field. */
export interface Stint {
	slot: number;
	from: number;
	to: number;
	/** From when on it had how much of its HP left, as a share of all of it. */
	steps: Array<readonly [at: number, share: number]>;
}

/** What a Pokémon did in the battle, and what was left of it. */
export interface Deeds {
	hp: number;
	maxHp: number;
	/** HP it took off the other side. */
	damage: number;
}

export interface BattleStory {
	turns: number;
	frames: Array<Frame>;
	stints: readonly [Array<Stint>, Array<Stint>];
	deeds: readonly [Array<Deeds>, Array<Deeds>];
	/** Who did the most damage for the side that won. Nobody in a draw, or when each side had only one. */
	best: { side: 0 | 1; slot: number } | undefined;
	/** By how much it was won. */
	margin: 'close' | 'solid' | 'clear' | undefined;
}

/** How many turns had passed when it showed: a turn's moves land as it ends, a free switch is made as it begins. */
const clockOf = (entry: BattleLogEntry) =>
	entry.category === 'switch' && !entry.fainted ? entry.turn - 1 : entry.turn;

export const tellBattle = (log: BattleLog, winner: Winner): BattleStory => {
	const turns = lengthOf(log);
	const frames: Array<Frame> = [{ at: 0, sides: log.start }];
	/** The turn of the last Charged Move: another one in the same turn comes after it. */
	let thrown = -1;
	for (const entry of log.entries) {
		const second = isThrown(entry) && entry.turn === thrown;
		if (isThrown(entry)) thrown = entry.turn;
		const at = Math.min(turns, Math.max(frames[frames.length - 1].at, clockOf(entry) + (second ? 1 : 0)));
		const { sides: before } = frames[frames.length - 1];
		// in the forms they are seen in: the last move of a battle doesn't change them any more
		const seen = (side: 0 | 1): SideState => {
			const [was, is] = [before[side], entry.after[side]];
			const same = was.slot === is.slot && !turnedBetween(before, entry.after, side);
			return same ? { ...is, formId: was.formId } : is;
		};
		frames.push({ at, sides: [seen(0), seen(1)], entry });
	}

	const maxOf = (side: 0 | 1, slot: number) => log.start[side].team[slot];
	const stintsOf = (side: 0 | 1) => {
		const stints: Array<Stint> = [];
		for (const { at, sides } of frames) {
			const { slot, hp } = sides[side];
			const share = hp / maxOf(side, slot);
			const last = stints.at(-1);
			if (last?.slot === slot) {
				if (last.steps[last.steps.length - 1][1] !== share) last.steps.push([at, share]);
			} else {
				if (last) last.to = at;
				stints.push({ slot, from: at, to: turns, steps: [[at, share]] });
			}
		}
		return stints.filter(({ from, to }) => to > from);
	};

	const end = frames[frames.length - 1].sides;
	const deeds = ([0, 1] as const).map((side) =>
		end[side].team.map((hp, slot): Deeds => ({ hp, maxHp: maxOf(side, slot), damage: 0 }))
	) as [Array<Deeds>, Array<Deeds>];
	for (const entry of log.entries) {
		if (entry.category !== 'switch') deeds[entry.actor][entry.after[entry.actor].slot].damage += entry.damage;
	}
	const mostOf = (side: 0 | 1) => {
		const damage = deeds[side].map((of) => of.damage);
		return damage.indexOf(Math.max(...damage));
	};
	const left = winner === null ? 0 : end[winner].team.reduce((sum, hp, slot) => sum + hp / maxOf(winner, slot), 0);
	const share = winner === null ? 0 : left / end[winner].team.length;
	return {
		turns,
		frames,
		stints: [stintsOf(0), stintsOf(1)],
		deeds,
		best: winner === null || end[winner].team.length === 1 ? undefined : { side: winner, slot: mostOf(winner) },
		margin: winner === null ? undefined : share < 0.2 ? 'close' : share < 0.5 ? 'solid' : 'clear',
	};
};

/** Something to tell of a battle: a Charged Move, a switch, or what became of a Pokémon. */
export interface Moment {
	at: number;
	entry: BattleLogEntry;
	/** Whose moment it is, by the side and the place in its team, and the form it was in. */
	side: 0 | 1;
	slot: number;
	formId: string;
	/** What the entry did to that Pokémon, when that is what there is to tell: it changed its form, or fainted. */
	fate?: Turning | 'fainted';
}
/** Aegislash changes to do something, before it is done. All the others change because something was. */
const FIRST: ReadonlySet<Turning | undefined> = new Set<Turning>(['blade', 'shield']);
/** What Cramorant spits is a move of its own, and that tells it. */
const UNTOLD: ReadonlySet<Turning | undefined> = new Set<Turning | undefined>(['spat', 'other', undefined]);

/** What there is to tell of a battle besides its Fast Moves, in the order it happened. */
export const momentsOf = ({ frames }: Pick<BattleStory, 'frames'>): Array<Moment> =>
	frames.flatMap(({ at, entry, sides }, i): Array<Moment> => {
		if (!entry) return [];
		const { actor, category } = entry;
		const before = frames[i - 1].sides;
		const turned = ([0, 1] as const).map((side) => turnedBetween(before, sides, side));
		const of = (side: 0 | 1, fate?: Moment['fate']): Moment => ({
			at,
			entry,
			side,
			slot: sides[side].slot,
			formId: sides[side].formId,
			...(fate && { fate }),
		});
		const changes = (first: boolean) =>
			([0, 1] as const).flatMap((side) =>
				UNTOLD.has(turned[side]) || FIRST.has(turned[side]) !== first ? [] : [of(side, turned[side])]
			);
		return [
			...changes(true),
			...(category === 'fast'
				? []
				: [
						{
							...of(actor),
							// the form it did it in, not the one it took on after that
							...(turned[actor] && !FIRST.has(turned[actor]) && { formId: before[actor].formId }),
						},
					]),
			...changes(false),
			...([0, 1] as const).flatMap((side) => (before[side].hp > 0 && sides[side].hp <= 0 ? [of(side, 'fainted')] : [])),
		];
	});
/** A picture along a side's timeline: how a Pokémon came to be on the field, its other forms, where it fell, and that its side won. */
export interface Mark {
	kind: 'lead' | 'switch' | 'next' | 'form' | 'fainted' | 'won';
	at: number;
	slot: number;
	formId: string;
	/** Who it was switched for. */
	from?: Pick<SideState, 'slot' | 'formId'>;
}
export const marksOf = (story: Pick<BattleStory, 'frames' | 'turns'>, winner: Winner): [Array<Mark>, Array<Mark>] => {
	const moments = momentsOf(story);
	const of = (side: 0 | 1): Array<Mark> => {
		const { slot, formId } = story.frames[0].sides[side];
		const lead = { at: 0, slot, formId };
		return [
			{ kind: 'lead', ...lead },
			...moments.flatMap(({ side: whose, at, slot, formId, fate, entry }): Array<Mark> => {
				if (whose !== side) return [];
				if (fate) return [{ kind: fate === 'fainted' ? fate : 'form', at, slot, formId }];
				if (entry.category !== 'switch') return [];
				if (entry.fainted) return [{ kind: 'next', at, slot, formId }];
				const { sides } = story.frames[story.frames.findIndex((frame) => frame.entry === entry) - 1];
				const from = { slot: sides[side].slot, formId: sides[side].formId };
				return [{ kind: 'switch', at, slot, formId, from }];
			}),
			...(winner === side ? [{ ...lead, kind: 'won' as const, at: story.turns }] : []),
		];
	};
	return [of(0), of(1)];
};

/** The ones of the same moment together, in their order. */
export const atOnce = <T extends { at: number }>(things: ReadonlyArray<T>): Array<[T, ...Array<T>]> => {
	const groups: Array<[T, ...Array<T>]> = [];
	for (const thing of things) {
		const last = groups.at(-1);
		if (last?.[0].at === thing.at) last.push(thing);
		else groups.push([thing]);
	}
	return groups;
};

/**
 * Where to put things in a row that is so wide, each as near as can be to where it wants to begin, in their order and without covering
 * each other. When there are too many for that, they overlap evenly.
 */
export const placeInRow = (things: ReadonlyArray<{ start: number; width: number }>, room: number): Array<number> => {
	const last = things.at(-1);
	if (!last) return [];
	/** How far along each one is when they stand side by side. */
	const beside: Array<number> = [];
	things.reduce((sum, { width }) => (beside.push(sum), sum + width), 0);
	const slack = room - last.width - beside[beside.length - 1];
	if (slack <= 0) {
		const squeeze = beside[beside.length - 1] ? (room - last.width) / beside[beside.length - 1] : 0;
		return beside.map((x) => x * squeeze);
	}
	// those that would get in each other's way stand side by side, around the middle of where they want to be
	const groups: Array<{ sum: number; count: number }> = [];
	things.forEach(({ start }, i) => {
		groups.push({ sum: start - beside[i], count: 1 });
		for (;;) {
			const [before, group] = groups.slice(-2);
			if (!group || before.sum / before.count <= group.sum / group.count) break;
			groups.splice(-2, 2, { sum: before.sum + group.sum, count: before.count + group.count });
		}
	});
	const shifts = groups.flatMap(({ sum, count }) =>
		Array.from({ length: count }, () => Math.min(slack, Math.max(0, sum / count)))
	);
	return beside.map((x, i) => x + shifts[i]);
};

/** How things stood after that many turns. */
export const frameAt = ({ frames }: BattleStory, turns: number): Frame =>
	frames.findLast(({ at }) => at <= turns) ?? frames[0];

/** Where to put the times under a battle, in turns: at round seconds, no more of them than fit, and none too close to the end. */
export const ticksOf = (turns: number, most = 8): Array<number> => {
	const step = [10, 20, 30, 60, 120, 240].find((s) => turns / s <= most) ?? 480;
	return Array.from({ length: Math.floor((turns * 0.95) / step) + 1 }, (_, i) => i * step);
};
