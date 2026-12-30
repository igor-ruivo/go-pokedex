import { describe, expect, it } from 'vitest';

import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import { BATTLE_JOBS, type BattleJob, openArena } from './battle-jobs';
import { LEAGUE_CP } from './league-caps';
import golden from './pvp-sim/__fixtures__/golden.json';
import { createSimContext, type SpeciesInfo } from './pvp-sim/context';
import type { RankedEntry } from './pvp-sim/team-eval';

const { species, ranking } = golden.leagues.great as unknown as {
	species: Array<SpeciesInfo>;
	ranking: Array<RankedEntry>;
};
const builder = {
	...golden.builder,
	simulator: { verified: true, changedSources: [], unknownMechanics: [] },
} as unknown as TeamBuilderData;
const byId = new Map(species.map((s) => [s.speciesId, s]));
const ctx = createSimContext('great', builder, (id) => byId.get(id), LEAGUE_CP.great);
const slots = ranking.map((r) => ({ speciesId: r.speciesId, moveset: r.moveset.filter((m) => m !== 'none') }));
const teamAt = (i: number) => [0, 13, 29].map((step) => slots[(i + step) % slots.length]);

describe('battles fought away from the page', () => {
	it('come back the way they are fought on it', () => {
		// what goes to a worker and what comes back from it are copies
		const fight = openArena(structuredClone({ builder, species }));
		for (const at of [0, 4, 9]) {
			const sides = [teamAt(at), teamAt(at * 5 + 7)] as const;
			for (const job of Object.keys(BATTLE_JOBS) as Array<BattleJob>) {
				const away = structuredClone(fight(job, { league: 'great', cpCap: LEAGUE_CP.great }, sides, [1, 1]));
				expect(away).toEqual(BATTLE_JOBS[job](ctx, sides, [1, 1]));
			}
		}
	});
});
