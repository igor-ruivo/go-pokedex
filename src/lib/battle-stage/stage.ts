import type { BattleLog, SideState } from '../pvp-sim/battle';
import { isReflex, type Turning, typeIn } from './forms';
import type { StageHit, StageScript, StatChange } from './script';
import type { Camera } from './stadium';

/** What the battle stage is told (see scene.ts for the field and hud.ts for what is written over it). */

export type Side = 0 | 1;

/** Ours from behind, theirs from the front, either of them close up, in small on the card of a teammate, and thrown across the field. */
export type View = 'back' | 'front' | 'close' | 'card' | 'thrown';

export interface Sprite {
	/** The Pokémon alone, without the empty room around it, and its white silhouette. */
	image: CanvasImageSource;
	white: CanvasImageSource;
	/** How big it is and how far it floats above the ground, 1 being the size of the picture it was cut from. */
	w: number;
	h: number;
	hover: number;
	/** How big a pixel of that picture is in it, and how far from the middle of the picture it was: the measure for its other forms. */
	zoom: number;
	mid: number;
	/** How far to the right the upper part of one seen from behind comes, 1 being its whole width: that part can hide the opponent. */
	reach?: number;
}

export interface StageMove {
	id: string;
	name: string;
	type: string;
	cost: number;
}

export interface StagePokemon {
	name: string;
	/** Its species: the form it is shown in while it waits for its turn. */
	formId: string;
	cp: number;
	shadow: boolean;
	charged: ReadonlyArray<StageMove>;
}
export type StageTeam = ReadonlyArray<StagePokemon>;

export type Effect = 'strong' | 'weak' | undefined;

/** What the player is asked, and what they have called for: only in a battle that is being played. */
export interface StagePlayer {
	ask: { kind: 'shield' | 'replace'; open: number; until: number } | undefined;
	/** Their answer, once they have decided on a shield. */
	shielding: boolean | undefined;
	/** The teammate that is about to come in. */
	called: number | undefined;
	/** The Charged Move they pressed last, by its place, and when; `waiting` until it begins. */
	pressed: { slot: number; at: number; waiting: boolean } | undefined;
}

/** The game's own words, those in capitals already so. */
export interface StageText {
	cp: string;
	atk: string;
	def: string;
	/** Over the one that is hit… */
	strong: string;
	weak: string;
	blocked: string;
	/** …and under a move that would do that. */
	strongLabel: string;
	weakLabel: string;

	useShield: string;
	shieldUp: string;
	noShields: string;
	notNow: string;
	next: string;
	ready: string;
	excellent: string;
	go: string;
	result: string;
	/** A Charged Move of the opponent, before it hits… */
	using: (name: string, move: string) => string;
	/** …one that is not named, because the player fights this battle themselves… */
	incoming: string;
	/** …and any move that has. */
	used: (name: string, move: string) => string;
	/** What is said of a change of form, if anything; `formId` is the one it takes. */
	turned: (by: Turning, name: string, formId: string) => string | undefined;
	/** Whose Attack or Defense went up or down, and by how much. */
	whose: readonly [string, string];
	stat: (stat: StatChange['stat'], by: number) => string;
	/** How far a move is charged, from 0 to 1. */
	percent: (share: number) => string;
}

export interface StageArt {
	shield?: CanvasImageSource | undefined;
	shieldUsed?: CanvasImageSource | undefined;
	ball?: CanvasImageSource | undefined;
	ballOut?: CanvasImageSource | undefined;
	run?: CanvasImageSource | undefined;
	/** Who battles us, and how wide they are for their height. */
	trainer?: { image: CanvasImageSource; ratio: number } | undefined;
}

export interface Stage {
	log: BattleLog;
	script: StageScript;
	player: StagePlayer | undefined;
	teams: readonly [StageTeam, StageTeam];

	/** The player fights this battle, or has: as in the game, which Charged Move is coming is only told once it is thrown. */
	unannounced: boolean;
	winner: Side | null;
	/** Whether the result is one to celebrate: not one the player lost. */
	cheer: boolean;
	moveName: (moveId: string) => string;
	/** Text in capitals, the way its language writes them. */
	caps: (text: string) => string;
	typesOf: (formId: string, side: Side, slot: number) => ReadonlyArray<string>;
	/** How a move of this type goes against the types of a Pokémon. */
	effect: (type: string, against: ReadonlyArray<string>) => Effect;
	sprite: (formId: string, view: View, side: Side, slot: number) => Sprite | undefined;
	typeIcon: (type: string, tone: 'white' | 'dark') => CanvasImageSource | undefined;
	art: StageArt;
	text: StageText;
	font: string;
	/** No shaking and no flashes, for people who asked for less motion. */
	calm: boolean;
}

export interface Screen {
	/** The stage is `STAGE_W` wide and this high. */
	height: number;
	/** Room kept free at the top (a phone's camera and clock). */
	inset: number;
	backgrounds: Record<Camera, CanvasImageSource>;
}

export const pokemonOf = (stage: Stage, side: Side, state: SideState) => stage.teams[side][state.slot];

/** Its Charged Moves, of the types they have in the form it is in. */
export const chargedOf = (stage: Stage, side: Side, state: SideState): ReadonlyArray<StageMove> =>
	pokemonOf(stage, side, state).charged.map((move) => ({ ...move, type: typeIn(state.formId, move.id, move.type) }));

/** Whether a disguise took the hit. */
export const tookDecoy = (hit: StageHit): boolean => hit.changes.some(({ by }) => by === 'busted');

/** How a hit went, once it has landed. */
export const verdictOf = (stage: Stage, hit: StageHit): Effect => {
	const { entry } = hit;
	const other = entry.actor === 0 ? 1 : 0;
	const { formId, slot } = entry.after[other];
	return entry.shielded || tookDecoy(hit) || isReflex(entry)
		? undefined
		: stage.effect(entry.type, stage.typesOf(formId, other, slot));
};

/** The two shades of each type in the game, from the top of its buttons to the bottom. */
const TYPES: Record<string, readonly [string, string]> = {
	normal: ['#919aa2', '#a3a49e'],
	fire: ['#fd9b5a', '#fba74c'],
	water: ['#4f90d6', '#68c6d5'],
	electric: ['#f2d94e', '#fbe273'],
	grass: ['#5fbc51', '#5ac178'],
	ice: ['#6cccbf', '#91ddd6'],
	fighting: ['#ce416b', '#e74347'],
	poison: ['#a866c7', '#c261d4'],
	ground: ['#e09269', '#dea67e'],
	flying: ['#8da8dd', '#a1bcea'],
	psychic: ['#fb6a72', '#fe9f92'],
	bug: ['#93bb3a', '#afc836'],
	rock: ['#c7b78b', '#d6cb94'],
	ghost: ['#516aab', '#7571d0'],
	dragon: ['#0a6cbf', '#0180c7'],
	dark: ['#5a5366', '#6e7587'],
	steel: ['#5795a3', '#58a6aa'],
	fairy: ['#ef8fe6', '#f3a7e7'],
};
export const typeShades = (type: string) => TYPES[type.toLowerCase()] ?? TYPES.normal;
export const typeColor = (type: string) => typeShades(type)[0];
