import { describe, expect, it } from 'vitest';

import { parseRecord } from './battle-record';

describe('parseRecord', () => {
	it('reads what was kept', () => {
		expect(parseRecord('{"won":12,"lost":5}')).toEqual({ won: 12, lost: 5 });
	});
	it('starts from nothing when there is nothing, or nothing that makes sense', () => {
		for (const raw of [
			null,
			'',
			'null',
			'12',
			'{}',
			'{"won":1}',
			'{"won":-1,"lost":2}',
			'{"won":"3","lost":2}',
			'{"won":1.5,"lost":2}',
		])
			expect(parseRecord(raw)).toEqual({ won: 0, lost: 0 });
	});
});
