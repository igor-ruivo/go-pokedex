import { computeMoveEffectiveness, Effectiveness } from '../../utils/pokemon-helper';
import { TYPE_KEYS } from '../types';
import type { SimMove } from './types';

/** PvPoke's PvP damage constants (single-precision game values, hence the long decimals). */
export const DamageMultiplier = {
	BONUS: 1.2999999523162841796875,
	SUPER_EFFECTIVE: 1.60000002384185791015625,
	STAB: 1.2000000476837158203125,
	SHADOW_ATK: 1.2,
	SHADOW_DEF: 0.83333331,
	/** What a Mega's own “+” move deals more, by Mega Level (Base, High, Max, Super Max). */
	MEGA_BONUS: [1, 1.10000002384185791015625, 1.2000000476837158203125, 1.2999999523162841796875],
} as const;

/** Every attacking/defending type, alphabetical — the order PvPoke iterates them in. */
export const ALL_TYPES = TYPE_KEYS;

const effectivenessCache = new Map<string, number>();
const CHART_SUPER_EFFECTIVE: number = Effectiveness.Effective;

/**
 * Final effectiveness multiplier of an attack type against one or two
 * defending types (`'none'` marks a missing second type). Who is weak to what
 * comes from the app's single type chart, with the game's own 1.6: a damage that
 * falls right on a whole number depends on it. Results are memoised since the
 * chart is rebuilt on every call.
 */
export const getEffectiveness = (moveType: string, targetTypes: ReadonlyArray<string>): number => {
	const [first, second] = targetTypes.map((t) => t.toLowerCase());
	const key = `${moveType.toLowerCase()}|${first}|${second ?? ''}`;
	let value = effectivenessCache.get(key);
	if (value === undefined) {
		value = 1;
		for (const type of [first, second]) {
			if (!type || type === 'none') continue;
			const single = computeMoveEffectiveness(moveType.toLowerCase(), type);
			value *= single === CHART_SUPER_EFFECTIVE ? DamageMultiplier.SUPER_EFFECTIVE : single;
		}
		effectivenessCache.set(key, value);
	}
	return value;
};

/** The slice of a Pokémon the damage formula reads. */
export interface DamageParticipant {
	activeFormId: string;
	stats: { hp: number };
	typeEffectiveness: Record<string, number>;
	/** 1 to 4 (see `MEGA_BONUS`); 0 for a Pokémon that isn't a Mega. */
	megaLevel: number;
	getEffectiveStat: (index: 0 | 1) => number;
	getFormStats: (formId: string) => { atk: number };
}

/** The extra Charged Move of some Megas (Night Shade+…): all of PvPoke's `isMegaMove` moves are named this way, and no other. */
const isMegaMove = (move: SimMove): boolean => move.moveId.endsWith('_PLUS');

/** PvPoke's `DamageCalculator.damage` — the simulate-mode path (a Charged Move always lands at full charge). */
export const calculateDamage = (attacker: DamageParticipant, defender: DamageParticipant, move: SimMove): number => {
	const effectiveness = defender.typeEffectiveness[move.type];
	let attackStat = attacker.getEffectiveStat(0);
	const defenseStat = defender.getEffectiveStat(1);

	// Aegislash's Shield form throws Charged Moves with its Blade form's Attack.
	if (attacker.activeFormId === 'aegislash_shield' && move.category === 'charged') {
		attackStat = attacker.getFormStats('aegislash_blade').atk;
	}

	if (move.damageMethod === 'percentMaxHP') {
		return Math.floor((move.power / 100) * defender.stats.hp) + 1;
	}

	const megaMultiplier =
		attacker.megaLevel > 0 && isMegaMove(move) ? DamageMultiplier.MEGA_BONUS[attacker.megaLevel - 1] : 1;

	return (
		Math.floor(
			move.power *
				move.stab *
				(attackStat / defenseStat) *
				effectiveness *
				megaMultiplier *
				0.5 *
				DamageMultiplier.BONUS
		) + 1
	);
};
