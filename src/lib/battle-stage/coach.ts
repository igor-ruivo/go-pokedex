import { type TeamSlots, teamUp } from '../battle-sim';
import { type BattleLog, type Coach, SimBattle } from '../pvp-sim/battle';
import type { SimPokemon } from '../pvp-sim/pokemon';
import type { SimContext } from '../pvp-sim/types';

/**
 * Who sends in the Pokémon of a team the AI plays. It judges a matchup the way a good player does, by how it would end from where
 * both stand now, and only knows the Pokémon of the other team it has seen. The moves are not its business (see action-logic.ts).
 */

/** How a matchup ends for the first one: the share of its HP it has left, or minus the other one's when it loses. */
type Margin = number;

/** A matchup lost by less than this is played on: switching costs a turn, and the next one can't be answered for a while. */
const BAD = -0.12;
/** What a teammate has to do better for it to be worth it. */
const GOOD = 0.05;
const GAIN = 0.35;
/** One with less HP than this stays in: there is nothing left to save, and it keeps the switch. */
const SPENT = 0.2;
/** It doesn't always see it. */
const MISTAKE = 0.12;
/** Teammates this close to each other are as good as the same: which one comes is not to be counted on. */
const CLOSE = 0.08;

type Side = 0 | 1;

/** A Pokémon as it is now, or, when it is not `on` the field, as it would be when it comes in. */
interface Corner {
	side: Side;
	slot: number;
	now: SimPokemon;
	on: boolean;
}

/** Works out how matchups would end, on Pokémon of its own: the ones in the battle are left alone. */
export const makeSparring = (ctx: SimContext, slots: readonly [TeamSlots, TeamSlots]) => {
	const { teams: doubles } = teamUp(ctx, slots);
	const ring = new SimBattle();

	const pose = ({ side, slot, now, on }: Corner, shields: number) => {
		const double = doubles[side][slot];
		double.startHp = now.hp;
		double.startEnergy = now.energy;
		double.startStatBuffs = on ? [now.statBuffs[0], now.statBuffs[1]] : [0, 0];
		double.startFormId = on || !now.formChange?.resetOnSwitch ? now.activeFormId : now.startFormId;
		// the shields are the team's: one matchup is worth one of them
		double.setShields(Math.min(1, shields));
		return double;
	};

	return (mine: Corner, theirs: Corner, shields: readonly [number, number]): Margin => {
		const [a, b] = [pose(mine, shields[0]), pose(theirs, shields[1])];
		ring.setNewPokemon(a, 0);
		ring.setNewPokemon(b, 1);
		ring.simulate();
		return a.hp / a.stats.hp - b.hp / b.stats.hp;
	};
};
export const makeCoach = (
	side: Side,
	battle: SimBattle,
	teams: readonly [ReadonlyArray<SimPokemon>, ReadonlyArray<SimPokemon>],
	margin: ReturnType<typeof makeSparring>,
	log: BattleLog,
	random: () => number
): Coach => {
	const other = side === 0 ? 1 : 0;
	const slotOf = (s: Side) => teams[s].indexOf(battle.getActive(s));
	const cornerOf = (s: Side, slot: number): Corner => ({ side: s, slot, now: teams[s][slot], on: slot === slotOf(s) });
	const rate = (slot: number, theirSlot = slotOf(other)) =>
		margin(cornerOf(side, slot), cornerOf(other, theirSlot), [
			battle.getActive(side).shields,
			battle.getActive(other).shields,
		]);
	/** The teammate that does best by `score`. */
	const pick = (score: (slot: number) => Margin) => {
		const rated = battle.getReserves(side).map((slot) => ({ slot, margin: score(slot) }));
		rated.sort((a, b) => b.margin - a.margin);
		const [first, second] = rated;
		return second && first.margin - second.margin < CLOSE && random() < 0.5 ? second : first;
	};

	/** The matchup it last thought about, and what it decided to do when. */
	let thought = '';
	let plan: number | undefined;
	let from = 0;

	const think = (): number | undefined => {
		const mine = battle.getActive(side);
		if (battle.getReserves(side).length === 0 || mine.hp < mine.stats.hp * SPENT) return undefined;
		const now = rate(slotOf(side));
		if (now > BAD) return undefined;
		const best = pick((slot) => rate(slot));
		if (best.margin < GOOD || best.margin - now < GAIN || random() < MISTAKE) return undefined;
		return best.slot;
	};

	return {
		swap: () => {
			const active = [battle.getActive(side), battle.getActive(other)] as const;
			const quarter = (poke: SimPokemon) => Math.ceil((poke.hp / poke.stats.hp) * 4);
			const matchup = `${slotOf(side)}|${slotOf(other)}`;
			// it thinks again when something has changed, not in every turn
			const scene = [matchup, ...active.flatMap((poke) => [poke.shields, quarter(poke)])].join('|');
			if (scene !== thought) {
				const isNew = !thought.startsWith(`${matchup}|`);
				thought = scene;
				plan = think();
				// nobody answers a Pokémon in the very turn they see it
				from = battle.getTurns() + (isNew ? 2 + Math.floor(random() * 4) : 0);
			}
			if (plan === undefined || battle.getTurns() < from) return undefined;
			const slot = plan;
			plan = undefined;
			return slot;
		},
		next: () => {
			if (battle.getActive(other).hp > 0) return pick((slot) => rate(slot)).slot;
			// both have fainted: the best against whoever it has seen that is still there
			const seen = new Set([0]);
			for (const e of log.entries) if (e.category === 'switch' && e.actor === other) seen.add(e.slot);
			const left = battle.getReserves(other).filter((slot) => seen.has(slot));
			return pick((slot) =>
				left.length > 0
					? left.reduce((sum, theirSlot) => sum + rate(slot, theirSlot), 0) / left.length
					: teams[side][slot].hp / teams[side][slot].stats.hp
			).slot;
		},
	};
};
