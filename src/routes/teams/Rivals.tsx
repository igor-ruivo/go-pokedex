import { useTranslation } from 'react-i18next';

import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import { cleanName } from '../../lib/format';
import { R, TO_BATTLE } from '../../lib/nav';
import type { Bout } from '../../lib/rivals';
import { encodeTeam, type TeamSlotDescriptor } from '../../lib/team-analysis';
import { Score, TeamRow } from './battle-parts';
import type { RivalResults, TeamsData } from './useTeamsData';

/** A few of the league's best teams that beat this one, and a few it beats. Each opens the battle it was found out in. */
export const Rivals = ({
	league,
	data,
	team,
	results,
	stale,
}: {
	league: TeamLeague;
	data: TeamsData;
	team: ReadonlyArray<TeamSlotDescriptor>;
	results: RivalResults | undefined;
	stale: boolean;
}) => {
	const { t } = useTranslation('teams');
	if (!results) {
		return (
			<div className='r-tm-panel r-tm-loading'>
				<span className='r-spinner' role='status' aria-label={t('teams:threat.simulating')} />
			</div>
		);
	}
	const { fought, won, beats, losesTo, teams } = results;
	const list = (title: string, bouts: ReadonlyArray<Bout>) => (
		<section className='r-tm-panel' data-stale={stale ? '' : undefined}>
			<h3>{title}</h3>
			{bouts.length === 0 ? (
				<p className='r-muted'>{t('teams:rivals.none')}</p>
			) : (
				<ul className='r-tm-rivals'>
					{bouts.map(({ place, rating }) => {
						const rival = teams[place];
						return (
							<li key={place}>
								<TeamRow
									to={{
										pathname: R.teamsBattle,
										search: new URLSearchParams({
											league,
											vs: '3',
											a: encodeTeam(team),
											b: encodeTeam(rival),
										}).toString(),
									}}
									state={TO_BATTLE}
									team={rival.map(({ speciesId }) => ({
										name: cleanName(data.gamemaster[speciesId].speciesName),
										pokemon: data.gamemaster[speciesId],
									}))}
									aside={<Score rating={rating} />}
								/>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
	return (
		<>
			<p className='r-tm-intro'>{t('teams:rivals.tally', { n: won, total: fought })}</p>
			<div className='r-tm-duo r-tm-duo--even'>
				{list(t('teams:rivals.beaten'), beats)}
				{list(t('teams:rivals.lost'), losesTo)}
			</div>
			<p className='r-tm-legend'>{t('teams:rivals.score')}</p>
		</>
	);
};
