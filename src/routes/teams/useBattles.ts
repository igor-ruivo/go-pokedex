import { useQuery } from '@tanstack/react-query';
import { type MouseEvent, useDeferredValue, useEffect, useRef } from 'react';

import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import { BATTLE_JOBS, type BattleJob, type BattleJobs, type Sides } from '../../lib/battle-jobs';
import type { Shields } from '../../lib/battle-sim';
import { LEAGUE_CP } from '../../lib/league-caps';
import type { SimContext } from '../../lib/pvp-sim/types';
import { holdStill } from '../../utils/hold-still';
import { fightAway, openArena } from '../../workers/battle-client';
import { speciesInfoOf, type TeamsData } from './useTeamsData';

const arenaKey = ({ builder, gamemaster }: TeamsData) =>
	`${Object.keys(gamemaster).length}|${Object.keys(builder?.moves ?? {}).length}`;

const open = (data: TeamsData) =>
	openArena(arenaKey(data), () => ({
		// what no battle needs is a good part of what would be sent
		builder: { ...data.builder!, pools: {}, superMegaIvs: {} },
		species: Object.values(data.gamemaster).map(speciesInfoOf),
	}));

/** Gets the worker ready, so that the first battle doesn't have to wait for it. */
export const useArena = (data: TeamsData) => {
	useEffect(() => {
		if (data.ready) open(data).catch(() => undefined);
	}, [data]);
};

/**
 * What a battle comes to, once it has been fought: until then `undefined`, and the page goes on. Without `sides` there is none to fight.
 */
export const useBattleJob = <K extends BattleJob>(
	job: K,
	{ league, data, ctx }: { league: TeamLeague; data: TeamsData; ctx: SimContext },
	sides: Sides | undefined,
	shields: Shields
): ReturnType<BattleJobs[K]> | undefined => {
	const { data: result } = useQuery({
		queryKey: ['battle', job, league, arenaKey(data), sides, shields],
		enabled: !!sides,
		staleTime: Infinity,
		gcTime: 10 * 60 * 1000,
		retry: false,
		structuralSharing: false,
		queryFn: async ({ signal }): Promise<ReturnType<BattleJobs[K]>> => {
			try {
				await open(data);
				return await fightAway(job, { league, cpCap: LEAGUE_CP[league] }, sides!, shields, signal);
			} catch (error) {
				if (signal.aborted) throw error;
				// no worker to be had: better late than never
				return BATTLE_JOBS[job](ctx, sides!, shields) as ReturnType<BattleJobs[K]>;
			}
		},
	});
	// there is a lot to draw once it is in, and that needn't be all at once either
	const drawn = useDeferredValue(result);
	return drawn === result ? result : undefined;
};

/**
 * The part of a battle's page that was last clicked, which a change of teams or rules leaves where it is on the screen: the phone at the top
 * goes back to its lobby then, and is not as tall, and the score over it comes and goes. On the phone itself, it is the phone that stays.
 */
export const useTouched = () => {
	const part = useRef<() => Element | null | undefined>(undefined);
	return {
		onClickCapture: ({ target, currentTarget }: MouseEvent) => {
			const clicked = [...currentTarget.children].find((child) => child.contains(target as Node));
			// another battle is another phone
			part.current = () => (clicked?.matches('.r-bt-stage') ? currentTarget.querySelector('.r-bt-phone') : clicked);
		},
		hold: () => {
			if (part.current) holdStill(part.current);
		},
	};
};
