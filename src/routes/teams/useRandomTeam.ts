import { useRef } from 'react';

import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import { drawLineup, LINEUP_SIZE } from '../../lib/battle-link';
import { LEAGUE_CP } from '../../lib/league-caps';
import { varyBuild } from '../../lib/random-build';
import type { TeamSlotDescriptor } from '../../lib/team-analysis';
import { useTeamRanking } from '../../queries/teams';
import type { TeamsData } from './useTeamsData';

/** For how many teams nobody comes back. */
const TEAMS_APART = 3;

/**
 * Draws a team of the league at random, as someone may really have it: another one than the team that is there `now`, and than the last few.
 * It doesn't wait for the ranking of teams: until that is there, teams are made of the league's best Pokémon.
 */
export const useRandomTeam = (league: TeamLeague, data: TeamsData) => {
	const ranking = useTeamRanking({ later: true }).data?.leagues[league];
	const recent = useRef<ReadonlyArray<TeamSlotDescriptor>>([]);
	return (now: ReadonlyArray<TeamSlotDescriptor> = []): Array<TeamSlotDescriptor> | undefined => {
		const teams = ranking ? [...ranking.byScore, ...ranking.byThreat] : [];
		const drawn = drawLineup(data, Math.random, [...now, ...recent.current], teams);
		if (drawn) recent.current = [...drawn, ...recent.current].slice(0, TEAMS_APART * LINEUP_SIZE);
		return drawn?.map((slot) => varyBuild(slot, data, LEAGUE_CP[league], Math.random));
	};
};
