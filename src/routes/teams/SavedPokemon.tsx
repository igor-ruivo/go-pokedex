import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShadowMark } from '../../components/ShadowMark';
import { SpriteImg } from '../../components/Sprite';
import { TeamTabIcon } from '../../components/team-tab-icons';
import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import { useDismiss } from '../../hooks/useDismiss';
import { type OpenLineup, placeInLineup } from '../../lib/battle-link';
import { canonicalSlot } from '../../lib/canonical-slot';
import { usePokemonCollection } from '../../lib/pokemon-collection';
import type { SimContext } from '../../lib/pvp-sim/types';
import { slotIdentityKey, type TeamSlotDescriptor } from '../../lib/team-analysis';
import { comboSlots } from '../../lib/team-combinations';
import { sanitizeTeam } from '../../lib/team-sanitize';
import type { useFighters } from './useFighters';
import { analyzeTeam } from './useTeamAnalysis';
import type { TeamsData } from './useTeamsData';

/**
 * The Pokémon the player has saved in this league ("My Pokémon"), to fight with as they are: their moves, IVs and level. Without a
 * `place` it goes through the open places of the team, or the whole of one that has none, a Pokémon with every tap. There is nothing to see for a player who has none saved.
 */
export const SavedPokemon = ({
	league,
	data,
	ctx,
	fighterOf,
	team,
	place,
	compact = false,
	onTeam,
}: {
	league: TeamLeague;
	data: TeamsData;
	ctx: SimContext;
	fighterOf: ReturnType<typeof useFighters>['fighterOf'];
	team: OpenLineup;
	/** The only place that is to be filled. */
	place?: number;
	/** The button is only its picture. */
	compact?: boolean;
	onTeam: (team: OpenLineup) => void;
}) => {
	const { t } = useTranslation(['teams']);
	const [open, setOpen] = useState(false);
	const [next, setNext] = useState(0);
	const at = place ?? next;
	const rootRef = useDismiss<HTMLSpanElement>(open, () => setOpen(false), { dim: false });

	const collection = usePokemonCollection();
	const entries = useMemo(
		() =>
			collection
				.filter((entry) => entry.league === league)
				.sort((a, b) => a.addedAt - b.addedAt)
				// one the league doesn't rank any more cannot battle in it
				.flatMap((entry) => sanitizeTeam(comboSlots(entry).slice(0, 1), data).map((slot) => ({ ...entry, slot }))),
		[collection, league, data]
	);
	const rows = useMemo(
		() =>
			open
				? entries.map(({ id, nickname, slot }) => ({
						id,
						nickname,
						slot,
						fighter: fighterOf(slot, analyzeTeam(league, ctx, data, [slot])?.members[0]?.stats.cp ?? 0),
					}))
				: [],
		[open, entries, fighterOf, league, ctx, data]
	);
	if (entries.length === 0) return null;

	const label = t('teams:page.collectionTab');
	const keyOf = (slot: TeamSlotDescriptor) => slotIdentityKey(canonicalSlot(slot, league, data));
	const keys = team.map((slot) => slot && keyOf(slot));
	const nameAt = (i: number) => {
		const slot = team[i];
		return slot && fighterOf(slot, 0).name;
	};
	const replacing = (i: number) => {
		const name = nameAt(i);
		return name ? t('teams:picker.replaceTitle', { name }) : t('teams:picker.title');
	};
	const openPlace = (slots: OpenLineup) => slots.findIndex((slot) => !slot);
	const pick = (placed: NonNullable<ReturnType<typeof placeInLineup>>) => {
		onTeam(placed.team);
		// one that took the place of its own kind leaves the turn where it was
		const after = placed.place === at ? at + 1 : at;
		const then = openPlace(team) < 0 ? after : openPlace(placed.team);
		if (place !== undefined || then < 0 || then >= team.length) setOpen(false);
		else setNext(then);
	};

	return (
		<span className='r-tm-saved' ref={rootRef}>
			<button
				type='button'
				className={`r-tm-btn r-tm-btn--ghost${compact ? ' r-bt-act' : ''}`}
				aria-label={label}
				title={compact ? label : undefined}
				aria-expanded={open}
				aria-haspopup='dialog'
				onClick={() => {
					setNext(Math.max(0, openPlace(team)));
					setOpen(!open);
				}}
			>
				<span className='r-tm-saved-icon'>
					<TeamTabIcon id='collection' />
				</span>
				{!compact && label}
			</button>
			{open && (
				<div className='r-tm-saved-pop' role='dialog' aria-label={label}>
					{place === undefined && (
						<div className='r-tm-saved-team'>
							{team.map((slot, i) => (
								<button
									key={i}
									type='button'
									aria-label={replacing(i)}
									aria-pressed={i === at}
									onClick={() => setNext(i)}
								>
									<i aria-hidden='true'>{i + 1}</i>
									{slot && <SpriteImg pokemon={data.gamemaster[slot.speciesId]} />}
								</button>
							))}
						</div>
					)}
					{place === undefined && (
						<p className='r-tm-saved-turn' aria-live='polite'>
							{replacing(at)}
						</p>
					)}
					<ul>
						{rows.map(({ id, nickname, slot, fighter }) => {
							const there = keys.indexOf(keyOf(slot));
							const placed = placeInLineup(team, at, slot, data);
							// in a dialog about one Pokémon, no other one changes
							const elsewhere = place !== undefined && placed !== undefined && placed.place !== place;
							const status =
								there >= 0 || elsewhere ? t('teams:picker.inTeam') : !placed ? t('teams:picker.megaTaken') : undefined;
							return (
								<li key={id}>
									<button
										type='button'
										disabled={status !== undefined}
										data-active={there >= 0 ? '' : undefined}
										onClick={() => placed && pick(placed)}
									>
										<span className='r-tm-saved-art'>
											<SpriteImg pokemon={fighter.pokemon} loading='lazy' />
											{fighter.pokemon.isShadow && <ShadowMark />}
										</span>
										<span className='r-tm-saved-who'>
											<b>{nickname ?? fighter.name}</b>
											<small>{[fighter.fast, ...fighter.charged.map((m) => m.name)].join(' · ')}</small>
										</span>
										<span className='r-tm-saved-side'>
											<span>
												{t('teams:builder.cp')} <b>{fighter.cp}</b>
											</span>
											{status && <em>{status}</em>}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				</div>
			)}
		</span>
	);
};
