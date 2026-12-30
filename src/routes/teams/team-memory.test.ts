import { describe, expect, it } from 'vitest';

import { lastFought, parseFought, rememberFought } from './team-memory';

describe('who the player last fought with', () => {
	it('is nobody before the first battle, or when what was kept makes no sense', () => {
		expect(lastFought('great', 'team')).toBeUndefined();
		for (const raw of [null, '', 'null', '12', '[]', '{']) expect(parseFought(raw)).toEqual({});
	});
	it('is kept for each league, a team apart from a Pokémon on its own', () => {
		rememberFought('great', 'team', 'azumarill,medicham,corviknight');
		rememberFought('great', 'single', 'mimikyu');
		rememberFought('ultra', 'single', 'swampert');
		rememberFought('great', 'single', 'quagsire');
		expect(lastFought('great', 'team')).toBe('azumarill,medicham,corviknight');
		expect(lastFought('great', 'single')).toBe('quagsire');
		expect(lastFought('ultra', 'single')).toBe('swampert');
		expect(lastFought('ultra', 'team')).toBeUndefined();
	});
});
