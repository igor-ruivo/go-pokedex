import { describe, expect, it } from 'vitest';

import { isOver, lastChange, rankPerfection } from './format';

describe('isOver', () => {
	it('is from the very moment an event ends', () => {
		expect([999, 1000, 1001].map((now) => isOver({ endDate: 1000 }, now))).toEqual([false, true, true]);
	});
});

describe('lastChange', () => {
	const events = [
		{ startDate: 100, endDate: 500 },
		{ startDate: 300, endDate: 900 },
	];

	it('only changes when an event begins or ends', () => {
		expect([0, 99, 100, 299, 300, 499, 500, 899, 900, 5000].map((now) => lastChange(events, now))).toEqual([
			0, 0, 100, 100, 300, 300, 500, 500, 900, 900,
		]);
	});

	it('tells as much about them as the time itself', () => {
		for (let now = 0; now < 1000; now += 50)
			for (const event of events) {
				const last = lastChange(events, now);
				expect(isOver(event, last)).toBe(isOver(event, now));
				expect(event.startDate <= last).toBe(event.startDate <= now);
			}
	});
});

describe('rankPerfection', () => {
	it('is 100% for rank 1', () => {
		expect(rankPerfection(1)).toBe(100);
	});

	it('is 0% for the worst possible rank (4096)', () => {
		expect(rankPerfection(4096)).toBe(0);
	});

	it('matches the Azumarill Great League rank-2 case (~99.98%, not the stat-product-range 96%)', () => {
		expect(rankPerfection(2)).toBeCloseTo(99.97557998, 5);
	});

	it('is linear in rank position', () => {
		expect(rankPerfection(2048.5)).toBeCloseTo(50, 5);
	});
});
