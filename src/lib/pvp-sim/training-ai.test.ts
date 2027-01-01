import { describe, expect, it, vi } from 'vitest';

import type { TeamBuilderData } from '../../DTOs/ITeamBuilder';
import { teamUp } from '../battle-sim';
import { LEAGUE_CP } from '../league-caps';
import golden from './__fixtures__/golden.json';
import type { BattleLog, Coach, SimBattle } from './battle';
import { createSimContext, type SpeciesInfo } from './context';
import type { SimPokemon } from './pokemon';
import type { RankedEntry } from './team-eval';
import { TrainingAI } from './training-ai';

vi.setConfig({ testTimeout: 120_000 });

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
const slotOf = (id: string) => slots.find((s) => s.speciesId === id)!;

const seeded = (seed: number) => () => {
	seed = (seed * 1664525 + 1013904223) % 4294967296;
	return seed / 4294967296;
};

/** All of a Pokémon that the battle goes by: what the AI tries out on it must leave no trace there. */
const stateOf = (poke: SimPokemon) => {
	const { index, hp, energy, cooldown, shields, shieldsUsed, hasActed, chargedMovesOnly, faintSource } = poke;
	const { activeFormId, originalFormId, startFormId, startHp, startEnergy, startCooldown, startingShields } = poke;
	return structuredClone({
		...{ index, hp, energy, cooldown, shields, shieldsUsed, hasActed, chargedMovesOnly, faintSource },
		...{ activeFormId, originalFormId, startFormId, startHp, startEnergy, startCooldown, startingShields },
		stats: poke.stats,
		types: poke.types,
		buffs: [poke.statBuffs, poke.startStatBuffs, poke.nativeStatBuffs],
		fast: poke.fastMove.moveId,
		charged: poke.chargedMoves.map((move) => move.moveId),
	});
};

describe('what the AI thinks through', () => {
	/** Teams of those that change their form, whose stats and moves change with it, against others. */
	const matches = [
		[['mimikyu', 'aegislash_shield', 'morpeko_full_belly'].map(slotOf), slots.slice(0, 3)],
		[slots.slice(3, 6), ['cramorant', 'minior_core', 'mimikyu'].map(slotOf)],
		[slots.slice(6, 9), slots.slice(9, 12)],
	] as const;

	it('leaves the battle as it was, and the other side with what it has settled on', () => {
		let checked = 0;
		matches.forEach((match, i) => {
			const random = seeded(i);
			const { battle, teams } = teamUp(ctx, match, [2, 2]);
			/** The same AI, seen to touch nothing. */
			const watched = (side: 0 | 1): Coach => {
				const ai = new TrainingAI(side, battle, random);
				const look = <T>(think: () => T): T => {
					const before = teams.flat().map(stateOf);
					const other = battle.getActive(side === 0 ? 1 : 0);
					const plans = [other.baitShields, other.farmEnergy];
					const thought = think();
					expect(teams.flat().map(stateOf)).toEqual(before);
					expect([other.baitShields, other.farmEnergy]).toEqual(plans);
					expect(battle.getOpponent(side)).toBe(other);
					checked++;
					return thought;
				};
				return {
					evaluate: () => look(() => ai.evaluate()),
					act: () => ai.act(),
					next: () => look(() => ai.next()),
					pickTime: () => ai.pickTime(),
					shields: () => look(() => ai.shields()),
				};
			};
			const log: BattleLog = { start: [] as unknown as BattleLog['start'], entries: [], turns: 0 };
			const steps = battle.duel({ coaches: [watched(0), watched(1)], random }, log);
			while (!steps.next().done);
			expect(log.turns).toBeGreaterThan(10);
		});
		expect(checked).toBeGreaterThan(30);
	});

	it('only sends in someone who can battle', () => {
		matches.forEach((match, i) => {
			const random = seeded(i + 20);
			const { battle, teams } = teamUp(ctx, match, [1, 1]);
			const ai = new TrainingAI(0, battle, random);
			battle.prepare();
			for (let n = 0; n < 20; n++) expect([1, 2]).toContain(ai.next());
			teams[0][1].hp = 0;
			for (let n = 0; n < 5; n++) expect(ai.next()).toBe(2);
		});
	});
});

describe('how long it takes to pick who comes next', () => {
	const pickTime = (timer: number, left: number, random: number) => {
		const team = [0, 1, 2].map((slot) => ({ hp: slot < left ? 1 : 0 }));
		const battle = { getSwitchWait: () => timer, getTeam: () => team } as unknown as SimBattle;
		return new TrainingAI(1, battle, () => random).pickTime();
	};

	it('is half a second, when there is nothing to gain from waiting', () => {
		expect(pickTime(0, 2, 0.9)).toBe(500);
		expect(pickTime(30000, 1, 0.9)).toBe(500);
	});
	it('is two to seven seconds while it can’t switch, to let that clock run down', () => {
		expect(pickTime(30000, 2, 0)).toBe(2000);
		expect(pickTime(30000, 2, 0.9999)).toBe(6999);
		// not much longer than there is to wait
		expect(pickTime(3000, 2, 0.9999)).toBe(3999);
	});
});
