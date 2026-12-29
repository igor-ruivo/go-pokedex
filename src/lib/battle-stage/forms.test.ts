import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../../DTOs/ITeamBuilder';
import { recordBattle, type Shields } from '../battle-sim';
import { LEAGUE_CP } from '../league-caps';
import golden from '../pvp-sim/__fixtures__/golden.json';
import type { BattleLog } from '../pvp-sim/battle';
import { createSimContext, type SpeciesInfo } from '../pvp-sim/context';
import type { RankedEntry } from '../pvp-sim/team-eval';
import { Duel } from './duel';
import { artOf, benchForm, firstForm, type FormChange, formsOf, isReflex, isThrown, typeIn } from './forms';
import {
	buildScript,
	changeAt,
	INTRO_MS,
	lastFormAt,
	lengthOf,
	sceneAt,
	sidesAt,
	type StageScript,
	TURN_MS,
	turnAt,
} from './script';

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

const CHANGERS = ['aegislash_shield', 'mimikyu', 'minior_core', 'morpeko_full_belly', 'cramorant'];
/** Every one of them against a spread of the pool, from either side. */
const battles = CHANGERS.flatMap((id) => {
	const own = slots.find((s) => s.speciesId === id)!;
	return slots
		.filter((_, i) => i % 3 === 0)
		.flatMap((foe) =>
			(
				[
					[1, 1],
					[0, 2],
				] as Array<Shields>
			).flatMap((shields) =>
				(
					[
						[own, foe],
						[foe, own],
					] as const
				).map((pair) => {
					const { log } = recordBattle(ctx, pair, shields);
					return {
						name: `${pair[0].speciesId} v ${pair[1].speciesId} ${shields.join('-')}`,
						log,
						script: buildScript(log),
					};
				})
			)
		);
});
const changesIn = (script: StageScript) => script.hits.flatMap((h) => h.changes);
/** The forms a side goes through in the battle itself. What Morpeko and Cramorant change to after a move that ended it is not one. */
const formsIn = (log: BattleLog, side: 0 | 1) => {
	const forms = [log.start[side].formId];
	for (const { after } of log.entries) {
		const { formId } = after[side];
		const over = after.some(({ hp }) => hp <= 0);
		if (over && /^morpeko|^cramorant_g/.test(formId)) continue;
		if (formId !== forms.at(-1)) forms.push(formId);
	}
	return forms;
};

describe('the changes of form on the stage', () => {
	it('are the ones of the battle, one after the other', () => {
		const seen = new Set<FormChange['by']>();
		for (const { name, log, script } of battles) {
			for (const side of [0, 1] as const) {
				const changes = changesIn(script).filter((c) => c.side === side);
				expect([log.start[side].formId, ...changes.map((c) => c.to)], name).toEqual(formsIn(log, side));
				for (const [i, change] of changes.entries()) {
					seen.add(change.by);
					expect(change.begin, name).toBeLessThan(change.at);
					expect(change.at, name).toBeLessThan(change.end);
					if (i > 0) expect(change.at, name).toBeGreaterThan(changes[i - 1].at);
					expect(change.at, name).toBeLessThan(script.duration);
				}
			}
		}
		expect([...seen].sort()).toEqual(['blade', 'busted', 'caught', 'full', 'hungry', 'shell', 'shield', 'spat']);
	});

	it('show the old form until the moment of the change, and the new one from then on', () => {
		for (const { name, log, script } of battles) {
			for (const change of changesIn(script)) {
				expect(sidesAt(script, log, change.at - 1)[change.side].formId, name).toBe(change.from);
				expect(sidesAt(script, log, change.at)[change.side].formId, name).toBe(change.to);
				expect(changeAt(script, change.side, change.slot, change.at), name).toBe(change);
			}
			for (const side of [0, 1] as const) {
				expect(sidesAt(script, log, script.duration)[side].formId, name).toBe(formsIn(log, side).at(-1));
			}
		}
	});

	it('are not hidden by the next Charged Move', () => {
		for (const { name, script } of battles) {
			for (const hit of script.hits) {
				for (const change of hit.changes) {
					const scene = sceneAt(script, change.at);
					if (['hungry', 'full', 'caught', 'spat'].includes(change.by)) expect(scene, name).toBeUndefined();
					else if (hit.entry.category === 'charged') expect(scene, name).toBe(hit);
				}
			}
		}
	});

	it('have Aegislash attack with its blade, and take the hit behind its shield', () => {
		for (const { name, log, script } of battles) {
			for (const hit of script.hits) {
				const { actor, shielded } = hit.entry;
				if (!isThrown(hit.entry)) continue;
				const [user, target] = [
					sidesAt(script, log, hit.thrown)[actor],
					sidesAt(script, log, hit.impact)[actor === 0 ? 1 : 0],
				];
				if (firstForm(user.formId) === 'aegislash_shield') expect(user.formId, name).toBe('aegislash_blade');
				if (firstForm(target.formId) === 'aegislash_shield' && shielded) {
					expect(target.formId, name).toBe('aegislash_shield');
				}
			}
		}
	});
});

describe('what Cramorant fires back', () => {
	const fired = battles.flatMap((b) =>
		b.script.hits.flatMap((hit, i) => (isReflex(hit.entry) ? [{ ...b, hit, cause: b.script.hits[i - 1] }] : []))
	);

	it('follows the Charged Move that hit it at once, on the field, in the same tick', () => {
		expect(fired.length).toBeGreaterThan(5);
		for (const { name, log, script, hit, cause } of fired) {
			expect(isThrown(cause.entry), name).toBe(true);
			expect(cause.entry.turn, name).toBe(hit.entry.turn);
			expect(hit.start, name).toBeGreaterThanOrEqual(cause.back);
			expect(hit.start - cause.back, name).toBeLessThanOrEqual(2 * TURN_MS);
			expect(sceneAt(script, hit.impact), name).toBeUndefined();
			expect(turnAt(script, log, hit.impact), name).toBe(turnAt(script, log, cause.impact));
		}
	});

	it('comes before it faints, if that move was its last', () => {
		const last = fired.filter(({ hit }) => hit.entry.after[hit.entry.actor].hp <= 0);
		expect(last.length).toBeGreaterThan(0);
		for (const { name, script, hit } of last) {
			const fall = script.faints.find((f) => f.side === hit.entry.actor);
			expect(fall?.at, name).toBeGreaterThanOrEqual(hit.back);
		}
	});
});

describe('the shell of a Minior', () => {
	it('stops the battle while it breaks, also under a Fast Move', () => {
		let broken = 0;
		for (const { name, log, script } of battles) {
			for (const hit of script.hits) {
				const shell = hit.changes.find((c) => c.by === 'shell');
				if (!shell || hit.entry.category !== 'fast') continue;
				broken++;
				const clock = turnAt(script, log, shell.begin);
				// (but for the quiet turn after a Charged Move, which is one in which nothing happens)
				expect(turnAt(script, log, shell.end - TURN_MS), name).toBe(clock);
				// nothing else lands or begins meanwhile
				for (const { impact, entry } of script.hits) {
					if (entry.turn > hit.entry.turn) expect(impact, name).toBeGreaterThanOrEqual(shell.end);
				}
			}
		}
		expect(broken).toBeGreaterThan(3);
	});
});

describe('the clock with all of that', () => {
	it('starts at zero, goes up a tick at a time, and ends at the length of the battle', () => {
		for (const { name, log, script } of battles) {
			let last = 0;
			for (let ms = 0; ms <= script.duration; ms += TURN_MS) {
				const now = turnAt(script, log, ms);
				if (ms < INTRO_MS) expect(now, name).toBe(0);
				expect(now - last === 0 || now - last === 1, `${name} at ${ms}: ${last} → ${now}`).toBe(true);
				last = now;
			}
			expect(last, name).toBe(lengthOf(log));
			for (const { start, impact } of script.hits) expect([start % TURN_MS, impact % TURN_MS], name).toEqual([0, 0]);
		}
	});

	it('is the same for a battle that is played', () => {
		for (const id of CHANGERS) {
			const own = slots.find((s) => s.speciesId === id)!;
			const duel = new Duel(ctx, [[own], [slots[0]]], [1, 1]);
			duel.auto = true;
			let turn = 0;
			/** What was seen when it happened: the script is built again at every move, and must not change what has been. */
			const seen = new Map<string, number>();
			for (let i = 0; !duel.finished; i++) {
				if (i > 40000) throw new Error('the duel never ends');
				duel.throwMove(i % 2);
				if (duel.answerable) duel.answerShield(duel.log.entries.length % 2 === 0);
				duel.tick(16);
				const now = turnAt(duel.script, duel.log, duel.ms);
				expect(now, `${id} at ${duel.ms}`).toBeGreaterThanOrEqual(turn);
				turn = now;
				for (const [n, change] of changesIn(duel.script).entries()) {
					if (change.at > duel.ms) continue;
					const key = `${n} ${change.to}`;
					expect(seen.get(key) ?? change.at, `${id} ${key}`).toBe(change.at);
					seen.set(key, change.at);
				}
			}
			expect(changesIn(duel.script).map((c) => c.to)).toEqual(
				[0, 1].flatMap((s) => formsIn(duel.log, s as 0 | 1).slice(1))
			);
		}
	});
});

describe('the forms themselves', () => {
	it('are all brought for a Pokémon that changes, the first one first', () => {
		expect(formsOf('minior_core')).toEqual(['minior_meteor', 'minior_core']);
		expect(formsOf('cramorant')).toEqual(['cramorant', 'cramorant_gulping', 'cramorant_gorging']);
		expect(formsOf('medicham')).toEqual(['medicham']);
		for (const id of CHANGERS.flatMap(formsOf)) expect(artOf(id), id).toMatch(/^\d+(\.f[A-Z_]+)?\.icon\.png$/);
		expect(artOf('medicham')).toBeUndefined();
	});

	it('only last on the bench where something broke', () => {
		expect(benchForm('mimikyu', 'mimikyu_busted')).toBe('mimikyu_busted');
		expect(benchForm('minior_core', undefined)).toBe('minior_meteor');
		expect(benchForm('minior_core', 'minior_core')).toBe('minior_core');
		expect(benchForm('aegislash_shield', 'aegislash_blade')).toBe('aegislash_shield');
		const { script } = battles.find(({ name }) => name.startsWith('mimikyu v') && name.endsWith('0-2'))!;
		expect(lastFormAt(script, 0, 0, script.duration)).toBe('mimikyu_busted');
	});

	it('change the type of Aura Wheel and of nothing else', () => {
		expect(typeIn('morpeko_hangry', 'AURA_WHEEL_ELECTRIC', 'electric')).toBe('dark');
		expect(typeIn('morpeko_full_belly', 'AURA_WHEEL_ELECTRIC', 'electric')).toBe('electric');
		expect(typeIn('morpeko_hangry', 'PSYCHIC_FANGS', 'psychic')).toBe('psychic');
	});
});
