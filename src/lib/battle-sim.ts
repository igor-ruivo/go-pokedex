import { type BattleLog, SimBattle } from './pvp-sim/battle';
import { SimPokemon } from './pvp-sim/pokemon';
import type { SimContext, SimMove } from './pvp-sim/types';
import type { TeamSlotDescriptor } from './team-analysis';

/**
 * One Pokémon against another, for the Battle view: the outcome under every number of shields, the battle itself move by move,
 * and what each move does to the other side. All of it is the team rating's own simulator (`pvp-sim`).
 *
 * Every battle here is fought by two Pokémon made for it. The decision AI leaves a little behind on the ones it used (which
 * move it settled on as the best), and in about 1 matchup in 100 that tips the next battle: the team rating reuses its
 * Pokémon because PvPoke does and its scores must match, but a battle shown on its own can't depend on the one before it.
 */

export const SHIELD_COUNTS = [0, 1, 2] as const;
export type ShieldCount = (typeof SHIELD_COUNTS)[number];
/** The shields each side starts with, first Pokémon first. */
export type Shields = readonly [ShieldCount, ShieldCount];

/** Index of the winning side, or `null` for a draw. */
export type Winner = 0 | 1 | null;

export interface BattleOutcome {
	/** PvPoke's battle rating of each side, 0 to 1000: half for the damage dealt, half for the HP left. Above 500 is a win. */
	ratings: [number, number];
	hp: [number, number];
	maxHp: [number, number];
	/** The shields each has left. */
	shields: [number, number];
	winner: Winner;
}

export interface RecordedBattle {
	log: BattleLog;
	outcome: BattleOutcome;
}

export interface MoveReport {
	moveId: string;
	type: string;
	/** Damage to this opponent with no stat changes on either side. */
	damage: number;
	/** The same, as a share of the opponent's HP (it can go past 1). */
	share: number;
	/** Charged Moves only: how many Fast Moves each of the first throws takes, energy left over included. */
	fastMoves?: Array<number>;
}

export interface SideReport {
	fast: MoveReport;
	charged: Array<MoveReport>;
}

type Pair = [SimPokemon, SimPokemon];

const enlist = (ctx: SimContext, slot: TeamSlotDescriptor) => {
	const species = ctx.speciesById(slot.speciesId);
	if (!species) throw new Error(`Unknown species: ${slot.speciesId}`);
	return new SimPokemon(species, slot.moveset, ctx, slot.ivs, slot.level, slot.superMega);
};

export type TeamSlots = ReadonlyArray<TeamSlotDescriptor>;

/** Two teams, ready to fight a battle of their own. The shields are the team's. */
export const teamUp = (ctx: SimContext, slots: readonly [TeamSlots, TeamSlots], shields: Shields = [0, 0]) => {
	const battle = new SimBattle();
	const teams = slots.map((team) => team.map((slot) => enlist(ctx, slot))) as [Array<SimPokemon>, Array<SimPokemon>];
	for (const side of [0, 1] as const) {
		for (const poke of teams[side]) poke.setShields(shields[side]);
		battle.setTeam(teams[side], side);
	}
	return { battle, teams };
};

/** The same for two Pokémon. */
export const pairUp = (
	ctx: SimContext,
	slots: readonly [TeamSlotDescriptor, TeamSlotDescriptor],
	shields: Shields = [0, 0]
) => {
	const { battle, teams } = teamUp(ctx, [[slots[0]], [slots[1]]], shields);
	return { battle, pair: [teams[0][0], teams[1][0]] as Pair };
};
export const outcomeOf = ([a, b]: Pair): BattleOutcome => {
	const ratings: [number, number] = [a.getBattleRating(), b.getBattleRating()];
	return {
		ratings,
		hp: [a.hp, b.hp],
		maxHp: [a.stats.hp, b.stats.hp],
		shields: [a.shields, b.shields],
		winner: ratings[0] === ratings[1] ? null : ratings[0] > ratings[1] ? 0 : 1,
	};
};

/** How a battle ends by PvPoke's rules, which know a simultaneous knockout: what its ratings and tables are made of. */
export const simulateBattle = (
	ctx: SimContext,
	slots: readonly [TeamSlotDescriptor, TeamSlotDescriptor],
	shields: Shields
): BattleOutcome => {
	const { battle, pair } = pairUp(ctx, slots, shields);
	battle.simulate();
	return outcomeOf(pair);
};

/** The outcome under every number of shields: `matrix[first's shields][second's shields]`. */
export const shieldMatrix = (
	ctx: SimContext,
	slots: readonly [TeamSlotDescriptor, TeamSlotDescriptor]
): Array<Array<BattleOutcome>> =>
	SHIELD_COUNTS.map((first) => SHIELD_COUNTS.map((second) => simulateBattle(ctx, slots, [first, second])));

/** Who won, from how the battle was left: the side with more Pokémon standing, or when that says nothing, with more HP. */
export const winnerOf = (log: BattleLog): Winner => {
	const [a, b] = ([0, 1] as const).map((side) => {
		const team = (log.entries.at(-1)?.after ?? log.start)[side].team;
		return {
			left: team.filter((hp) => hp > 0).length,
			hp: team.reduce((sum, hp, i) => sum + hp / log.start[side].team[i], 0),
		};
	});
	const ahead = a.left - b.left || a.hp - b.hp;
	return ahead === 0 ? null : ahead > 0 ? 0 : 1;
};

/**
 * PvPoke's battle rating of each side, 0 to 1000: half for the HP it took off the other one, half for what it kept of its own. For two
 * Pokémon it is PvPoke's number; for two teams, whose battles PvPoke does not rate, it counts the three of them alike.
 */
export const ratingsOf = (log: BattleLog): [number, number] => {
	const after = log.entries.at(-1)?.after ?? log.start;
	const winner = winnerOf(log);
	const mean = (side: 0 | 1, share: (hp: number, max: number) => number) => {
		const { team } = after[side];
		return team.reduce((sum, hp, slot) => sum + share(Math.max(0, hp), log.start[side].team[slot]), 0) / team.length;
	};
	const of = (side: 0 | 1): number => {
		const lost = mean(side === 0 ? 1 : 0, (hp, max) => (max - hp) / max);
		const rating = Math.floor(500 * lost + 500 * mean(side, (hp, max) => hp / max));
		// a hair's breadth is still a win; and when time runs out, whoever has more Pokémon left has won
		return winner === null ? 500 : winner === side ? Math.max(501, rating) : Math.min(499, rating);
	};
	return [of(0), of(1)];
};

/** How the player did next to the AI, which fought the same battle in their place. */
export type Comparison = 'wayBetter' | 'better' | 'same' | 'worse' | 'wayWorse';
/** So many points of the rating apart, one did better than the other; and so many, a lot better. */
const APART = 50;
const FAR_APART = 200;
/** Compares the player's rating with the AI's. To win where it loses is always better, however close both battles were. */
export const compareToAI = (mine: number, its: number): Comparison => {
	const [ahead, turned] = [mine - its, Math.sign(mine - 500) !== Math.sign(its - 500)];
	if (Math.abs(ahead) < APART && !turned) return 'same';
	const far = Math.abs(ahead) >= FAR_APART;
	return ahead > 0 ? (far ? 'wayBetter' : 'better') : far ? 'wayWorse' : 'worse';
};

/**
 * Who goes first each time two Pokémon with the same Attack throw a Charged Move at once: chance, as in the game, but the same in
 * every visit, and for the same Pokémon whichever side it is on.
 */
const tossFor = (slots: readonly [TeamSlotDescriptor, TeamSlotDescriptor], shields: Shields) => {
	const [one, other] = slots.map((slot, side) => JSON.stringify([slot, shields[side]]));
	const swapped = one > other;
	let seed = 20260623;
	for (const c of swapped ? other + one : one + other) seed = (seed * 31 + c.charCodeAt(0)) % 4294967296;
	return () => {
		seed = (seed * 1664525 + 1013904223) % 4294967296;
		return seed / 4294967296 < 0.5 === swapped ? 1 : 0;
	};
};

/**
 * One battle, move by move, as the game would have it: where PvPoke has both knock each other out with their Charged Moves, one of
 * them goes first and the other doesn't get to attack anymore. Everywhere else it is the same battle.
 */
export const recordBattle = (
	ctx: SimContext,
	slots: readonly [TeamSlotDescriptor, TeamSlotDescriptor],
	shields: Shields
): RecordedBattle => {
	const { battle, pair } = pairUp(ctx, slots, shields);
	const log = battle.record(tossFor(slots, shields));
	return { log, outcome: outcomeOf(pair) };
};

const MAX_ENERGY = 100;

/** How many Fast Moves each of the first `throws` uses of a Charged Move takes, thrown as soon as it is ready. */
export const fastMovesPerThrow = (cost: number, gain: number, throws = 3): Array<number> => {
	if (cost <= 0 || gain <= 0) return [];
	let energy = 0;
	return Array.from({ length: throws }, () => {
		let used = 0;
		while (energy < cost && used < MAX_ENERGY) {
			energy = Math.min(MAX_ENERGY, energy + gain);
			used++;
		}
		energy -= cost;
		return used;
	});
};

/** What each side's moves do to the other, and who throws first when both have a Charged Move ready. */
export const matchupReport = (
	ctx: SimContext,
	slots: readonly [TeamSlotDescriptor, TeamSlotDescriptor]
): { sides: [SideReport, SideReport]; priority: Winner } => {
	const { battle, pair } = pairUp(ctx, slots);
	battle.prepare();

	const report = (poke: SimPokemon, opponent: SimPokemon): SideReport => {
		// Aegislash's Shield form attacks for 1 and gains 6 whatever its Fast Move is (see `SimBattle.useMove`).
		const charging = poke.activeFormId === 'aegislash_shield';
		const gain = charging ? 6 : poke.fastMove.energyGain;
		const describe = (move: SimMove, damage = move.damage): MoveReport => ({
			moveId: move.moveId,
			type: move.type,
			damage,
			share: damage / opponent.stats.hp,
		});
		return {
			fast: describe(poke.fastMove, charging ? 1 : undefined),
			charged: poke.chargedMoves.map((move) => ({
				...describe(move),
				fastMoves: fastMovesPerThrow(move.energy, gain),
			})),
		};
	};

	const [a, b] = pair;
	return {
		sides: [report(a, b), report(b, a)],
		priority: a.stats.atk === b.stats.atk ? null : a.stats.atk > b.stats.atk ? 0 : 1,
	};
};

/** The turns that have passed as battle time: two of them a second, "0:23.5". One that is still on does not count yet. */
export const turnClock = (turns: number): string => {
	const whole = Math.floor(turns);
	const seconds = Math.floor(whole / 2);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${whole % 2 ? 5 : 0}`;
};
