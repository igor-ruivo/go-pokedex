import { describe, expect, it } from 'vitest';

import { isBackAt, type Place } from './last-place';

const HERE = 'https://go-pokedex.com/pokemon/plusle/';
const place: Place = { url: HERE, y: 900, at: 1_000_000 };
const LATER = place.at + 60 * 60 * 1000;

describe('coming back to a page', () => {
	it('is a reload or a step through the history, however long the page was open or away', () => {
		expect(isBackAt(place, HERE, 'reload', LATER)).toBe(true);
		expect(isBackAt(place, HERE, 'back_forward', LATER)).toBe(true);
	});
	it('is also the same address right away: a reload that went through 404.html', () => {
		expect(isBackAt(place, HERE, 'navigate', place.at + 500)).toBe(true);
		expect(isBackAt(place, HERE, 'navigate', LATER)).toBe(false);
	});
	it('is never another page, or a first visit', () => {
		expect(isBackAt(place, 'https://go-pokedex.com/', 'reload', place.at + 500)).toBe(false);
		expect(isBackAt(undefined, HERE, 'reload', LATER)).toBe(false);
	});
});
