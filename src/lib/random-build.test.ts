import { describe, expect, it } from 'vitest';

import type { TeamBuilderMove } from '../DTOs/ITeamBuilder';
import { cpAt } from './pvp-sim/cp';
import { goodSpreads, varyBuild } from './random-build';
import type { TeamSlotDescriptor } from './team-analysis';

const AZUMARILL = { atk: 112, def: 152, hp: 225 };
const seeded = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const move = (type: string, numbers: Pick<TeamBuilderMove, 'power' | 'energy' | 'energyGain' | 'turns'>) => ({
	abbreviation: '',
	type,
	cooldown: numbers.turns * 500,
	...numbers,
});
const fast = (type: string, power: number, energyGain: number, turns: number) =>
	move(type, { power, energy: 0, energyGain, turns });
const charged = (type: string, power: number, energy: number) => move(type, { power, energy, energyGain: 0, turns: 1 });

const data = {
	builder: {
		forms: {},
		moves: {
			BUBBLE: fast('water', 8, 11, 3),
			ROCK_SMASH: fast('fighting', 9, 7, 3),
			ICE_BEAM: charged('ice', 90, 55),
			PLAY_ROUGH: charged('fairy', 90, 60),
			HYDRO_PUMP: charged('water', 130, 75),
			HYDRO_CANNON: charged('water', 80, 40),
			RETURN: charged('normal', 130, 70),
			FRUSTRATION: charged('normal', 10, 70),
		},
		pools: {
			azumarill: {
				fast: ['BUBBLE', 'ROCK_SMASH'],
				charged: ['ICE_BEAM', 'PLAY_ROUGH', 'HYDRO_PUMP', 'HYDRO_CANNON', 'RETURN', 'FRUSTRATION'],
				elite: ['HYDRO_CANNON'],
				legacy: [],
			},
		},
	},
	gamemaster: { azumarill: { types: ['Water', 'Fairy'], baseStats: AZUMARILL } },
} as unknown as Parameters<typeof varyBuild>[1];

const TIMES = 800;
const draw = (slot: TeamSlotDescriptor, cpCap: number) => {
	const random = seeded(7);
	return Array.from({ length: TIMES }, () => varyBuild(slot, data, cpCap, random));
};
const plain: TeamSlotDescriptor = { speciesId: 'azumarill', moveset: ['BUBBLE', 'ICE_BEAM', 'PLAY_ROUGH'] };

describe('goodSpreads', () => {
	it('starts with the best one, and has none that is over the cap or far behind', () => {
		const spreads = goodSpreads(AZUMARILL, 1500);
		expect(spreads[0]).toMatchObject({ ivs: [0, 15, 15], level: 45.5 });
		for (const { ivs, level, product } of spreads) {
			expect(cpAt(AZUMARILL, ivs, level)).toBeLessThanOrEqual(1500);
			if (level < 50) expect(cpAt(AZUMARILL, ivs, level + 0.5)).toBeGreaterThan(1500);
			expect(product).toBeGreaterThanOrEqual(spreads[0].product * 0.97);
		}
	});

	it('is about the IVs alone where CP has no limit, up to the level the Pokémon can reach', () => {
		const spreads = goodSpreads(AZUMARILL, 10000, 52);
		expect(spreads[0]).toMatchObject({ ivs: [15, 15, 15], level: 52 });
		for (const { ivs, level } of spreads) {
			expect(level).toBe(52);
			expect(ivs[0] + ivs[1] + ivs[2]).toBeGreaterThan(30);
		}
	});
});

describe('varyBuild', () => {
	it('gives good IVs, of which the best are the exception where CP is limited, and common elsewhere', () => {
		const [capped, open] = [draw(plain, 1500), draw(plain, 10000)];
		const perfect = (slots: ReadonlyArray<TeamSlotDescriptor>) => slots.filter(({ ivs }) => !ivs).length / TIMES;
		expect(perfect(capped)).toBeGreaterThan(0.08);
		expect(perfect(capped)).toBeLessThan(0.25);
		expect(perfect(open)).toBeGreaterThan(0.4);
		expect(perfect(open)).toBeLessThan(0.65);

		const good = new Set(goodSpreads(AZUMARILL, 1500).map(({ ivs }) => ivs.join()));
		const drawn = capped.flatMap(({ ivs }) => (ivs ? [ivs.join()] : []));
		for (const ivs of drawn) expect(good).toContain(ivs);
		expect(new Set(drawn).size).toBeGreaterThan(50);
	});

	it('changes one of the moves only now and then, more often one that takes an Elite TM', () => {
		const changed = (slot: TeamSlotDescriptor) =>
			draw(slot, 1500).filter(({ moveset }) => moveset.join() !== slot.moveset.join());
		const usual = changed(plain);
		expect(usual.length / TIMES).toBeGreaterThan(0.02);
		expect(usual.length / TIMES).toBeLessThan(0.1);
		for (const { moveset } of usual) {
			expect(moveset[0]).toBe('BUBBLE');
			// nothing that is hard to get, that only a purified one has, or that nobody wants
			expect(moveset.slice(1)).toContain('HYDRO_PUMP');
			expect(moveset.filter((move) => plain.moveset.includes(move))).toHaveLength(2);
		}

		const elite = changed({ speciesId: 'azumarill', moveset: ['BUBBLE', 'HYDRO_CANNON', 'PLAY_ROUGH'] });
		expect(elite.length).toBeGreaterThan(usual.length * 1.5);
		for (const { moveset } of elite) {
			expect(moveset).not.toContain('HYDRO_CANNON');
			expect(moveset).toContain('PLAY_ROUGH');
		}
	});

	it('leaves the moves alone when it does not know which others there are', () => {
		const bare = { ...data, builder: { ...data.builder!, pools: undefined } } as unknown as typeof data;
		const random = seeded(3);
		for (let i = 0; i < 200; i++) expect(varyBuild(plain, bare, 1500, random).moveset).toEqual(plain.moveset);
	});
});
