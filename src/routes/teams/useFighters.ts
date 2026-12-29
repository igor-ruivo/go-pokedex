import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useLanguage } from '../../contexts/language-context';
import { missileOf } from '../../lib/battle-stage/forms';
import { cleanName } from '../../lib/format';
import { bestIvsFor } from '../../lib/league-caps';
import type { SimContext } from '../../lib/pvp-sim/types';
import type { TeamSlotDescriptor } from '../../lib/team-analysis';
import type { BuildContext } from '../../lib/team-build';
import { useMoves } from '../../queries/moves';
import { translateMoveFromMoveId } from '../../utils/pokemon-helper';
import type { Fighter } from './battle-parts';
import type { TeamsData } from './useTeamsData';

/** What a build may be in a league. */
export const buildRulesOf = (data: TeamsData, cpCap: number): BuildContext => ({
	isSuperMegaSpecies: (id) => !!data.gamemaster[id]?.isSuperMega,
	defaultIvs: (id) => {
		const spread = bestIvsFor(data.builder, id, cpCap);
		return spread ? [spread[1], spread[2], spread[3]] : undefined;
	},
});

/** Names and figures of the Pokémon of a battle, as the stage and the tables around it show them. */
export const useFighters = (data: TeamsData, ctx: SimContext) => {
	const { currentGameLanguage: gl } = useLanguage();
	const { moves } = useMoves();
	const { t } = useTranslation('battle');
	/** What Cramorant fires back has no name in the game's data, and Aura Wheel only one for both of its types. */
	const missile = t('battle:form.missile');
	const moveName = useCallback(
		(moveId: string) =>
			missileOf(moveId)
				? missile
				: translateMoveFromMoveId(moveId === 'AURA_WHEEL_DARK' ? 'AURA_WHEEL_ELECTRIC' : moveId, moves, gl),
		[moves, gl, missile]
	);
	const fighterOf = useCallback(
		({ speciesId, moveset }: TeamSlotDescriptor, cp: number): Fighter => {
			const pokemon = data.gamemaster[speciesId];
			return {
				name: cleanName(pokemon.speciesName),
				pokemon,
				cp,
				fast: moveName(moveset[0]),
				charged: moveset
					.slice(1)
					.filter((id) => id !== 'none')
					.map((id) => ({ id, name: moveName(id), type: ctx.moves[id].type, cost: ctx.moves[id].energy })),
			};
		},
		[data, ctx, moveName]
	);
	return { moveName, fighterOf };
};
