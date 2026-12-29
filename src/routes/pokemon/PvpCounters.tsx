import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { ShadowMark } from '../../components/ShadowMark';
import { SpriteImg } from '../../components/Sprite';
import { useLanguage } from '../../contexts/language-context';
import type { ActiveLeague } from '../../DTOs/IActiveLeague';
import type { IGamemasterPokemon } from '../../DTOs/IGamemasterPokemon';
import { encodeShields } from '../../lib/battle-link';
import { COUNTER_SHIELDS, type Matchup } from '../../lib/counters';
import { cleanName } from '../../lib/format';
import { R } from '../../lib/nav';
import { typeVar } from '../../lib/types';
import { useMoves } from '../../queries/moves';
import { useMatchups, useTeamsData } from '../teams/useTeamsData';

/** Who a Pokémon beats in a league and who beats it, worked out by the Battle view's own simulator: each row opens that battle. */
export const PvpCounters = ({ pokemon, league }: { pokemon: IGamemasterPokemon; league: ActiveLeague }) => {
	const { t } = useTranslation(['pokemonDetail', 'battle']);
	const { currentGameLanguage: gl } = useLanguage();
	const { moves } = useMoves();
	const navigate = useNavigate();
	const data = useTeamsData(league.id);
	const { data: matchups, isError } = useMatchups(league.id, data, pokemon.speciesId);

	const name = cleanName(pokemon.speciesName);
	const note = (text: string) => (
		<div className='r-movecontent'>
			<div className='r-card' style={{ textAlign: 'center' }}>
				<p className='r-muted'>{text}</p>
			</div>
		</div>
	);
	if (data.failed || isError) return note(t('pokemonDetail:counters.noData'));
	if (data.ready && !data.rankList[pokemon.speciesId]) {
		return note(t('pokemonDetail:counters.notRankedInLeague', { name, league: league.title }));
	}
	if (!matchups) {
		return (
			<div className='r-loading' style={{ minHeight: '30dvh' }}>
				<div className='r-spinner' />
			</div>
		);
	}

	/** The two of them in the simulator, with the shields the score is from. */
	const battleWith = (opponent: string) =>
		`${R.teamsBattle}?${new URLSearchParams({ league: league.id, vs: '1', a: pokemon.speciesId, b: opponent, s: encodeShields(COUNTER_SHIELDS) }).toString()}`;
	const section = (title: string, list: ReadonlyArray<Matchup>) => (
		<>
			<div className='r-section-h'>{title}</div>
			<div className='r-ctr-list'>
				{list.length === 0 && <p className='r-muted'>{t('pokemonDetail:counters.noData')}</p>}
				{list.map((m, i) => {
					const p = data.gamemaster[m.opponent];
					if (!p) return null;
					return (
						<Link
							key={m.opponent}
							to={battleWith(m.opponent)}
							title={t('battle:simulate')}
							className='r-ctr-row r-ctr-row--match'
							style={{ ['--tc' as string]: typeVar(p.types[0]) }}
						>
							<span className='r-ctr-rank'>{i + 1}</span>
							<span className='r-ctr-art'>
								{p.isShadow && <ShadowMark />}
								<SpriteImg pokemon={p} loading='lazy' />
							</span>
							<span className='r-ctr-name'>{cleanName(p.speciesName)}</span>
							{/* wide screens: the moves that opponent is ranked with, and the matchup as a bar */}
							<span className='r-ctr-detail'>
								<span className='r-ctr-detail-moves'>
									{(data.rankList[m.opponent]?.moveset ?? [])
										.filter((mv) => mv !== 'none')
										.map((mv, mi) => (
											<Fragment key={mv}>
												{mi > 0 && <i>+</i>}
												<span
													role='link'
													tabIndex={0}
													className='r-ctr-detail-move'
													style={{ ['--tc' as string]: typeVar(moves[mv]?.type ?? '') }}
													onClick={(ev) => {
														ev.preventDefault();
														ev.stopPropagation();
														void navigate(R.move(mv));
													}}
													onKeyDown={(ev) => {
														if (ev.key === 'Enter') {
															ev.preventDefault();
															ev.stopPropagation();
															void navigate(R.move(mv));
														}
													}}
												>
													{moves[mv]?.moveName[gl] ?? cleanName(mv)}
												</span>
											</Fragment>
										))}
								</span>
								<span className='r-ctr-rating' data-tone={m.rating >= 500 ? 'win' : 'lose'}>
									<span style={{ ['--v' as string]: Math.min(1, Math.max(0, m.rating / 1000)) }} />
								</span>
							</span>
							<span className='r-ctr-score' data-tone={m.rating >= 500 ? 'win' : 'lose'}>
								{m.rating}
							</span>
						</Link>
					);
				})}
			</div>
		</>
	);

	return (
		<div className='r-movecontent'>
			<p className='r-ctr-blurb'>{t('pokemonDetail:counters.scoreHint')}</p>
			{section(t('pokemonDetail:counters.strongAgainst', { name, league: league.title }), matchups.wins)}
			{section(t('pokemonDetail:counters.weakAgainst', { name, league: league.title }), matchups.losses)}
		</div>
	);
};
