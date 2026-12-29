import { describe, expect, it } from 'vitest';

import type { IPostEntry } from '../DTOs/INews';
import { withoutHiddenEvents } from './hidden-events';

describe('withoutHiddenEvents', () => {
	const post = (id: string) => JSON.parse(JSON.stringify({ id })) as IPostEntry;

	it('leaves out every event of a hidden post, and nothing else', () => {
		const shown = [post('winter-holiday-2026-0'), post('2026_ana_blue_sky-0'), post('https://leekduck.com/events/x/')];
		expect(withoutHiddenEvents([post('2026_ana_blue-0'), ...shown, post('2026_ana_blue-12')])).toEqual(shown);
	});
});
