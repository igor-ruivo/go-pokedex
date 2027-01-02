import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { TeamBuilderData } from '../../DTOs/ITeamBuilder';
import type { ShieldCount } from '../battle-sim';
import { LEAGUE_CP } from '../league-caps';
import golden from '../pvp-sim/__fixtures__/golden.json';
import { createSimContext, type SpeciesInfo } from '../pvp-sim/context';
import type { RankedEntry } from '../pvp-sim/team-eval';
import type { TeamSlotDescriptor } from '../team-analysis';
import { Duel } from './duel';
import { drawHud, LAYOUT, movePlaces } from './hud';
import type { Ctx } from './paint';
import { sceneAt, sidesAt } from './script';
import type { Screen, Stage, StageTeam } from './stage';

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
const slots: Array<TeamSlotDescriptor> = ranking.map((r) => ({
	speciesId: r.speciesId,
	moveset: r.moveset.filter((m) => m !== 'none'),
}));

const seeded = (seed: number) => () => {
	seed = (seed * 1664525 + 1013904223) % 4294967296;
	return seed / 4294967296;
};

/** Something to draw on that only remembers what is written. */
const paper = () => {
	const written: Array<string> = [];
	const calls: Record<string, (...args: Array<never>) => unknown> = {
		measureText: (text: string) => ({ width: text.length * 6 }),
		fillText: (text: string) => written.push(text),
		createLinearGradient: () => ({ addColorStop: () => undefined }),
		createRadialGradient: () => ({ addColorStop: () => undefined }),
	};
	const canvas = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
		get: (own, key: string) => own[key] ?? calls[key] ?? (() => undefined),
	});
	return { ctx: canvas as unknown as Ctx, written };
};

const words = {
	using: (name: string, move: string) => `USING ${name} ${move}`,
	used: (name: string, move: string) => `USED ${name} ${move}`,
	incoming: 'INCOMING',
	percent: String,
	turned: () => undefined,
	stat: () => '',
	whose: ['', ''],
};
const stageOf = (duel: Duel, pair: ReadonlyArray<TeamSlotDescriptor>, unannounced: boolean): Stage => {
	const teams = pair.map(({ speciesId, moveset }) => [
		{
			name: speciesId,
			formId: speciesId,
			cp: 1500,
			shadow: false,
			charged: moveset.slice(1).map((id) => ({ id, name: id, type: ctx.moves[id].type, cost: ctx.moves[id].energy })),
		},
	]) as unknown as [StageTeam, StageTeam];
	const { log, script, ask, shielding, called, pressed } = duel;
	return {
		log,
		script,
		teams,
		unannounced,
		player: { ask, shielding, called, pressed },
		winner: null,
		cheer: false,
		moveName: (id) => id,
		caps: (text) => text,
		typesOf: () => ['normal'],
		effect: () => undefined,
		sprite: () => undefined,
		typeIcon: () => undefined,
		art: {},
		text: new Proxy(words, { get: (own, key) => own[key as keyof typeof words] ?? '' }) as unknown as Stage['text'],
		font: 'sans-serif',
		calm: true,
	};
};
/** Only the field is drawn on these. */
const none = undefined as unknown as CanvasImageSource;
const screen: Screen = { height: 852, inset: 0, backgrounds: { field: none, close: none } };

/** What is written while the opponent charges a move, and once they have thrown it. */
const readBattle = (shields: ShieldCount, unannounced: boolean) => {
	const pair = [slots[0], slots[1]];
	const duel = new Duel(ctx, [[pair[0]], [pair[1]]], [shields, 0], seeded(6));
	const read = { charging: new Set<string>(), thrown: new Set<string>() };
	while (!duel.finished) {
		if (duel.ask) duel.answerShield(true);
		else duel.press();
		duel.tick(50);
		const scene = sceneAt(duel.script, duel.ms);
		if (scene?.entry.actor !== 1) continue;
		const { ctx: canvas, written } = paper();
		drawHud(canvas, stageOf(duel, pair, unannounced), screen, sidesAt(duel.script, duel.log, duel.ms), duel.ms);
		for (const text of written) read[duel.ms < scene.thrown ? 'charging' : 'thrown'].add(text);
	}
	const theirs = pair[1].moveset;
	const names = (texts: Set<string>) => [...texts].some((text) => theirs.some((move) => text.includes(move)));
	return { ...read, namedBefore: names(read.charging), namedAfter: names(read.thrown) };
};

describe('the buttons of the Charged Moves', () => {
	const placed = (...ids: Array<string>) =>
		movePlaces(ids.map((id) => ({ id }))).map(({ x, raised, key }) => [
			Math.round(x),
			Math.round(LAYOUT.move.up + raised),
			key,
		]);

	it('are side by side when there are one or two', () => {
		expect(placed('A')).toEqual([[197, 91, 1]]);
		expect(placed('A', 'B')).toEqual([
			[122, 91, 1],
			[271, 91, 2],
		]);
	});

	// measured on a screenshot of the game, 3 pixels to a point: discs at 254, 589 and 924 from the left, 273, 413 and 273 from the end
	it('have the “+” move of a Mega Pokémon between the other two and higher, whatever its place in the moveset', () => {
		const [left, middle, right] = [
			[85, 91, 1],
			[197, 138, 5],
			[308, 91, 2],
		];
		expect(placed('A', 'B', 'C_PLUS')).toEqual([left, right, middle]);
		expect(placed('A', 'C_PLUS', 'B')).toEqual([left, middle, right]);
		expect(placed('C_PLUS', 'A', 'B')).toEqual([middle, left, right]);
		expect(placed('A', 'B', 'C')).toEqual([left, right, middle]);
	});
});

describe('the opponent’s Charged Move', () => {
	beforeAll(() => vi.stubGlobal('document', { createElement: () => ({ getContext: () => paper().ctx }) }));
	afterAll(() => void vi.unstubAllGlobals());

	// with a shield to decide on, and with none left to ask about
	it.each([2, 0] as const)('is not named before it is thrown when the player fights them (%i shields)', (shields) => {
		const read = readBattle(shields, true);
		expect(read.charging).toContain('INCOMING');
		expect(read.namedBefore).toBe(false);
		// then the game tells
		expect(read.namedAfter).toBe(true);
	});

	it.each([2, 0] as const)('is named right away in a simulation (%i shields)', (shields) => {
		const read = readBattle(shields, false);
		expect(read.charging).not.toContain('INCOMING');
		expect(read.namedBefore).toBe(true);
	});
});
