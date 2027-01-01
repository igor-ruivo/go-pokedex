import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../../DTOs/ITeamBuilder';
import golden from './__fixtures__/golden.json';
import { createSimContext } from './context';
import { calculateDamage, getEffectiveness } from './damage';
import { SimPokemon } from './pokemon';

const builder = golden.builder as unknown as TeamBuilderData;
const info = {
	speciesName: 'Mega',
	dex: 1,
	types: ['ghost', 'dark'],
	baseStats: { atk: 200, def: 200, hp: 200 },
	isShadow: false,
};
const [fast] = Object.entries(builder.moves).find(([, move]) => move.energyGain > 0)!;
const charged = { abbreviation: 'X', type: 'ghost', power: 100, energy: 45, energyGain: 0, cooldown: 500, turns: 1 };
const ctx = createSimContext(
	'great',
	{ ...builder, moves: { ...builder.moves, PLAIN: charged, MEGA_PLUS: charged } },
	(speciesId) => ({ ...info, speciesId, isMega: speciesId === 'x_mega' })
);
const make = (speciesId: string, superMega?: boolean) =>
	new SimPokemon(ctx.speciesById(speciesId)!, [fast, 'PLAIN', 'MEGA_PLUS'], ctx, [15, 15, 15], 20, superMega);

it("goes by the game's own 1.6, which a resistance doesn't quite cancel out", () => {
	expect(getEffectiveness('rock', ['ice', 'none'])).toBe(Math.fround(1.6));
	expect(getEffectiveness('rock', ['ice', 'ground'])).toBe(Math.fround(1.6) * 0.625);
	expect(getEffectiveness('normal', ['ghost', 'none'])).toBe(0.390625);
});

describe("PvPoke's Mega bonus", () => {
	const target = make('x');
	const damages = (poke: SimPokemon) => poke.chargedMoves.map((move) => calculateDamage(poke, target, move));

	it("makes a Mega's own “+” move stronger, and more so at Super Max", () => {
		const [plain, max] = damages(make('x_mega'));
		const [plainAtSuper, superMax] = damages(make('x_mega', true));
		expect(plainAtSuper).toBe(plain);
		expect(Math.abs(max - plain * 1.2)).toBeLessThan(1.5);
		expect(Math.abs(superMax - plain * 1.3)).toBeLessThan(1.5);
	});

	it('leaves everyone else alone', () => {
		const [plain, plus] = damages(make('x', true));
		expect(plus).toBe(plain);
	});
});
