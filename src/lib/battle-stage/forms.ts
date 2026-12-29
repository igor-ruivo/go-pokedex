import type { BattleLogEntry, SideState } from '../pvp-sim/battle';

/**
 * The Pokémon that change in the middle of a battle, as the stage shows them: which picture each form has, and when a change is seen.
 * What it does to the battle is not decided here but in pvp-sim, which takes it from PvPoke.
 */

/** What a change of form looks like. */
export type Turning =
	/** Aegislash draws its blade to attack, and takes its shield up again to use a Protect Shield. */
	| 'blade'
	| 'shield'
	/** The disguise that took a Charged Move for Mimikyu, and the shell of a Minior that has lost half of its HP. */
	| 'busted'
	| 'shell'
	/** Morpeko, after each Charged Move. */
	| 'hungry'
	| 'full'
	/** Cramorant dives and comes up with something in its beak, and spits it at whoever hits it. */
	| 'caught'
	| 'spat'
	| 'other';

interface Form {
	/** The form it begins a battle in: the others are drawn to its measure. */
	first: string;
	/** Its picture among the game's own (see `goSpriteUrl`). The game master only has one for each Pokémon, if that. */
	art: string;
	/** Where it is in that picture, which has a lot of room around it: its middle, and how much of the picture it takes up. */
	box: readonly [x: number, y: number, size: number];
	/** How it comes to be in it. */
	by: Turning;
}
const FORMS: Readonly<Record<string, Form>> = {
	aegislash_shield: { first: 'aegislash_shield', art: '681.fSHIELD', box: [0.51, 0.514, 0.668], by: 'shield' },
	aegislash_blade: { first: 'aegislash_shield', art: '681.fBLADE', box: [0.498, 0.49, 0.715], by: 'blade' },
	mimikyu: { first: 'mimikyu', art: '778.fDISGUISED', box: [0.543, 0.672, 0.43], by: 'other' },
	mimikyu_busted: { first: 'mimikyu', art: '778.fBUSTED', box: [0.58, 0.762, 0.426], by: 'busted' },
	minior_meteor: { first: 'minior_meteor', art: '774.fMETEOR', box: [0.5, 0.5, 0.344], by: 'other' },
	minior_core: { first: 'minior_meteor', art: '774.fRED', box: [0.498, 0.5, 0.344], by: 'shell' },
	morpeko_full_belly: { first: 'morpeko_full_belly', art: '877.fFULL_BELLY', box: [0.494, 0.699, 0.359], by: 'full' },
	morpeko_hangry: { first: 'morpeko_full_belly', art: '877.fHANGRY', box: [0.492, 0.701, 0.355], by: 'hungry' },
	cramorant: { first: 'cramorant', art: '845', box: [0.531, 0.531, 0.703], by: 'spat' },
	cramorant_gulping: { first: 'cramorant', art: '845.fGULPING', box: [0.533, 0.51, 0.738], by: 'caught' },
	cramorant_gorging: { first: 'cramorant', art: '845.fGORGING', box: [0.443, 0.49, 0.777], by: 'caught' },
	arrokuda: { first: 'arrokuda', art: '846', box: [0.535, 0.49, 0.422], by: 'other' },
	pikachu: { first: 'pikachu', art: '25', box: [0.57, 0.686, 0.395], by: 'other' },
};

export const artOf = (formId: string): string | undefined => {
	const form = FORMS[formId];
	return form && `${form.art}.icon.png`;
};
export const boxOf = (formId: string): Form['box'] | undefined => FORMS[formId]?.box;
/** The form it is measured by: its own, for all that don't change. */
export const firstForm = (formId: string): string => FORMS[formId]?.first ?? formId;
/** Every form a Pokémon can be seen in during a battle, the one it begins in first. */
export const formsOf = (speciesId: string): Array<string> => {
	const first = firstForm(speciesId);
	return [first, ...Object.keys(FORMS).filter((id) => id !== first && FORMS[id].first === first)];
};

/** What Cramorant fires back, by the move it is in the battle; and what it has in its beak in each form. */
const MISSILES: Readonly<Record<string, string>> = {
	GULP_MISSILE_ARROKUDA: 'arrokuda',
	GULP_MISSILE_PIKACHU: 'pikachu',
};
const PREY: Readonly<Record<string, string>> = { cramorant_gulping: 'arrokuda', cramorant_gorging: 'pikachu' };
export const PREYS: ReadonlyArray<string> = Object.values(MISSILES);
export const missileOf = (moveId: string): string | undefined => MISSILES[moveId];
export const preyOf = (formId: string): string | undefined => PREY[formId];

/** A Charged Move that nobody charges: it comes back at once at whoever has just hit its user, and no shield stops it. */
export const isReflex = (entry: BattleLogEntry): boolean =>
	entry.category === 'charged' && missileOf(entry.moveId) !== undefined;
/** A Charged Move that somebody threw. */
export const isThrown = (entry: BattleLogEntry): boolean => entry.category === 'charged' && !isReflex(entry);

/** What is lost for the rest of the battle: the disguise and the shell. All the other forms are over when the Pokémon leaves the field. */
const LASTING: ReadonlySet<string> = new Set(['mimikyu_busted', 'minior_core']);
/** The form a Pokémon waits for its turn in, given the last one it was seen in. */
export const benchForm = (speciesId: string, last: string | undefined): string =>
	last !== undefined && LASTING.has(last) ? last : firstForm(speciesId);

const turningOf = (from: string, to: string): Turning => {
	const by = FORMS[to]?.by ?? 'other';
	return FORMS[from]?.first === FORMS[to]?.first ? by : 'other';
};
type Sides = readonly [SideState, SideState];
/** What only comes once a move is over: when that move ended the battle, it doesn't come any more. */
const AFTERWARDS: ReadonlySet<Turning> = new Set(['hungry', 'full', 'caught']);
const isOver = (sides: Sides) => sides.some(({ team }) => team.every((hp) => hp <= 0));

/** How a side's Pokémon came to be in another form between two moments of a battle, if it is seen to be. */
export const turnedBetween = (before: Sides, after: Sides, side: 0 | 1): Turning | undefined => {
	const [was, is] = [before[side], after[side]];
	if (was.slot !== is.slot || was.formId === is.formId) return undefined;
	const by = turningOf(was.formId, is.formId);
	return AFTERWARDS.has(by) && isOver(after) ? undefined : by;
};
/** The type of a Charged Move that isn't the same in every form. */
export const typeIn = (formId: string, moveId: string, type: string): string => {
	if (!moveId.startsWith('AURA_WHEEL')) return type;
	return formId === 'morpeko_hangry' ? 'dark' : 'electric';
};

/** A change of form on the clock of the stage: it is on from `begin` to `end`, and from `at` on it is the new one that is seen. */
export interface FormChange {
	side: 0 | 1;
	slot: number;
	from: string;
	to: string;
	by: Turning;
	begin: number;
	at: number;
	end: number;
}

/** Fast Moves don't stop the battle, but the shell of a Minior does: it is seen to break for four turns. The game takes ten. */
export const BREAK_MS = 2000;
/** How long the changes take that come after a Charged Move, when the field is back in sight. */
export const AFTER_MS = 1000;
/** The moments of a move that a change goes by. */
interface Times {
	prepared: number;
	thrown: number;
	impact: number;
	back: number;
}
/** The changes of form a move brings about, each where the camera sees it. */
export const changesOf = (
	entry: BattleLogEntry,
	before: readonly [SideState, SideState],
	{ prepared, thrown, impact, back }: Times
): Array<FormChange> =>
	([0, 1] as const).flatMap((side): Array<FormChange> => {
		const [was, is] = [before[side], entry.after[side]];
		const by = turnedBetween(before, entry.after, side);
		if (entry.category === 'switch' || !by) return [];
		const [begin, at, end] = {
			blade: [prepared + 260, prepared + 700, prepared + 1400],
			// in time to take the hit in it
			shield: [impact - 700, impact - 480, impact - 40],
			busted: [impact + 60, impact + 200, impact + 1300],
			shell:
				entry.category === 'fast'
					? [impact + 100, impact + 1000, impact + BREAK_MS]
					: [impact + 60, impact + 480, impact + 1400],
			// once the field is back in sight
			hungry: [back + 100, back + 340, back + 900],
			full: [back + 100, back + 340, back + 900],
			caught: [back + 60, back + 400, back + AFTER_MS],
			spat: [thrown - 460, thrown, thrown + 460],
			other: [impact - 300, impact, impact + 420],
		}[by];
		return [{ side, slot: is.slot, from: was.formId, to: is.formId, by, begin, at, end }];
	});
