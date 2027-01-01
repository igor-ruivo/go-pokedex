import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { CustomLeaguePicker } from '../components/CustomLeaguePicker';
import { IconTabBar, type IconTabItem } from '../components/IconTabBar';
import { LeaguePicker, type LeaguePickerItem } from '../components/LeaguePicker';
import { teamTabIcon, type TeamTabId } from '../components/team-tab-icons';
import { useLanguage } from '../contexts/language-context';
import { isTeamLeague, type RankedTeam, TEAM_LEAGUES, type TeamLeague } from '../DTOs/ITeamBuilder';
import { usePlayOnChange } from '../hooks/usePlayOnChange';
import { LEAGUE_CP } from '../lib/league-caps';
import { leagueIcon } from '../lib/league-visuals';
import { modeColor, modeLabel, modeLabelLong, R, TO_BATTLE } from '../lib/nav';
import { encodeTeam, letterGrade, type ScoreParts, scoreTier, teamScore, threatPart } from '../lib/team-analysis';
import { resolveTeamLeague } from '../lib/team-league';
import { useLeagueDefinitions } from '../queries/leagues';
import { useGameTranslationsData } from '../utils/game-translations-store';
import { BattlePlan } from './teams/BattlePlan';
import { BattleView } from './teams/BattleView';
import { CoveragePanel } from './teams/CoveragePanel';
import { FavoriteStar } from './teams/FavoriteStar';
import { FavoriteTeams } from './teams/FavoriteTeams';
import { PokemonCollection } from './teams/PokemonCollection';
import { Rivals } from './teams/Rivals';
import { ScoreHero } from './teams/ScoreHero';
import { StatsPanel } from './teams/StatsPanel';
import { Suggestions } from './teams/Suggestions';
import { battleWith, builtFrom, lastTeamLeague } from './teams/team-memory';
import { TeamMini } from './teams/TeamMini';
import { SlotPicker, TeamStage } from './teams/TeamStage';
import { ThreatPanel } from './teams/ThreatPanel';
import { TopTeams } from './teams/TopTeams';
import { TypeProfile } from './teams/TypeProfile';
import { useTeamAnalysis } from './teams/useTeamAnalysis';
import {
	completeTeam,
	useRivals,
	useSimContext,
	useTeamEvaluation,
	useTeamsData,
	useTeamSuggestions,
} from './teams/useTeamsData';
import { useTeamState } from './teams/useTeamState';
import { pickToSlot, useTeamUpgrades } from './teams/useTeamUpgrades';
import { Warnings } from './teams/Warnings';

const LEAGUE_ICON_FALLBACK: Record<TeamLeague, string> = {
	great: '/images/leagues/cups/pogo_great_league.png',
	ultra: '/images/leagues/cups/pogo_ultra_league.png',
	master: '/images/leagues/cups/pogo_master_league.png',
};

const Teams = () => {
	const { t } = useTranslation(['teams', 'common', 'battle']);
	const { currentGameLanguage: gl } = useLanguage();
	const [params, setParams] = useSearchParams();
	const navigate = useNavigate();
	// Views of the same page: the builder, the battle, ranked teams, favorites, and the user's league collection.
	const { pathname } = useLocation();
	// (the host serves the prerendered pages with a trailing slash: /teams/collection/)
	const route = pathname.replace(/\/+$/, '');
	const tab: TeamTabId = route.endsWith('/top')
		? 'top'
		: route.endsWith('/favorites')
			? 'favorites'
			: route.endsWith('/collection')
				? 'collection'
				: route.endsWith('/battle')
					? 'battle'
					: 'builder';
	const gameTranslations = useGameTranslationsData();

	const leagueParam = params.get('league');
	// Without a league in the URL, the one visited last in this session (see team-memory.ts).
	const [rememberedLeague] = useState(lastTeamLeague);
	// The permanent leagues, or a rotating / custom cup that is active right now (`leagues.json`). A cup's id can only be
	// checked once that file has loaded; until then the page waits (below) instead of flashing Great League.
	const { leagues, fetchCompleted: leaguesLoaded } = useLeagueDefinitions();
	const wanted = isTeamLeague(leagueParam) ? leagueParam : rememberedLeague;
	const { league, pending: leaguePending } = resolveTeamLeague(wanted, leagues, leaguesLoaded);

	const data = useTeamsData(league);
	const ctx = useSimContext(league, data);
	const { team, setMember, setMove, setBuild, removeMember, replaceTeam, restoring } = useTeamState(
		data,
		league,
		tab === 'builder'
	);
	const analysis = useTeamAnalysis(league, ctx, data, team);

	// A build over the league's CP cap (a picked level or IVs the cap doesn't allow) is kept and shown with its CP in red, but it is
	// not rated: no score, no simulation and no suggestions until every Pokémon fits.
	const unreachable = !!analysis?.members.some((m) => m.stats.cp > LEAGUE_CP[league]);
	const full = team.length === 3 && !unreachable;
	const evaluationQuery = useTeamEvaluation(league, data, full ? team : []);
	const evaluation = full ? evaluationQuery.data : undefined;
	const simulating = full && evaluationQuery.isFetching && !evaluationQuery.data;
	const stale = full && evaluationQuery.isPlaceholderData;

	// Everything else is worked out automatically, but only after the rating is in — it all shares one worker.
	const rated = evaluationQuery.isSuccess && !evaluationQuery.isFetching;
	const rivalsQuery = useRivals(league, data, full ? team : [], tab === 'builder' && rated);
	const suggestionsQuery = useTeamSuggestions(league, data, team, rated);

	const [copied, setCopied] = useState(false);

	// "Suggestion" on a team of one or two: work out the best teammates and put them in the empty slots.
	const [suggesting, setSuggesting] = useState(false);
	const teamKeyRef = useRef('');
	const panelRef = useRef<HTMLDivElement>(null);
	usePlayOnChange(panelRef, tab, true);
	teamKeyRef.current = encodeTeam(team);
	const suggestTeammates = async () => {
		if (suggesting || !ctx || team.length < 1 || team.length > 2) return;
		const startedWith = encodeTeam(team);
		setSuggesting(true);
		try {
			const completed = await completeTeam(league, data, ctx, team);
			// Only if the team is still the one the suggestion was asked for.
			if (completed && teamKeyRef.current === startedWith) replaceTeam(completed);
		} finally {
			setSuggesting(false);
		}
	};
	// Which team slot the Pokémon picker is open for — set from a team card or from a Battle plan step.
	const [pickerFor, setPickerFor] = useState<number | null>(null);

	const parts: ScoreParts | undefined = useMemo(
		() =>
			analysis && full
				? {
						threat: evaluation ? threatPart(evaluation.threatScore) : undefined,
						defense: analysis.defense.score,
						offense: analysis.offense.score,
						bulk: analysis.grades.bulk.part,
						safety: analysis.grades.safety.part,
						consistency: analysis.grades.consistency.part,
					}
				: undefined,
		[analysis, evaluation, full]
	);
	const score = parts ? teamScore(parts) : undefined;
	const tier = score === undefined ? undefined : scoreTier(score);
	const upgrades = useTeamUpgrades(league, ctx, data, team, suggestionsQuery.data, score);

	// League labels come from the in-game translations (same source as the Rankings picker).
	const leagueItems: Array<LeaguePickerItem> = useMemo(
		() =>
			TEAM_LEAGUES.map((id) => ({
				id,
				label: modeLabel(id, gl, []),
				icon: leagueIcon(id) ?? LEAGUE_ICON_FALLBACK[id],
				color: modeColor(id),
			})),
		// `gameTranslations` isn't read directly — it's what tells this memo the translator data changed.
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[gl, gameTranslations]
	);

	const setLeague = (id: string) => {
		if (!isTeamLeague(id)) return;
		const next = new URLSearchParams(params);
		next.set('league', id);
		// in the Battle view the same Pokémon meet in the new league, as that league plays them: its own IVs, level and moves
		for (const side of ['a', 'b']) {
			const species = next
				.get(side)
				?.split(',')
				.map((member) => member.split(/[-@]/)[0]);
			if (species) next.set(side, species.join(','));
		}
		setParams(next, { replace: true });
	};

	const copyLink = async () => {
		await navigator.clipboard?.writeText(window.location.href);
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1800);
	};

	const tabItems: Array<IconTabItem> = [
		{ id: 'builder', label: t('teams:page.builderTab'), icon: teamTabIcon('builder') },
		{ id: 'battle', label: t('teams:page.battleTab'), icon: teamTabIcon('battle') },
		{ id: 'top', label: t('teams:page.topTab'), icon: teamTabIcon('top') },
		{ id: 'collection', label: t('teams:page.collectionTab'), icon: teamTabIcon('collection') },
		{ id: 'favorites', label: t('teams:page.favoritesTab'), icon: teamTabIcon('favorites') },
	];

	// Switching tabs keeps the league. A whole team goes along from the builder to the battle and back; elsewhere, with a click on the list.
	const goToTab = (id: string) => {
		const toFight = id === 'battle' && tab === 'builder' && team.length === 3;
		const next = new URLSearchParams(toFight ? battleWith(league, encodeTeam(team)) : { league });
		const fought = id === 'builder' && tab === 'battle' && params.get('vs') !== '1' ? builtFrom(league) : undefined;
		if (fought) next.set('t', fought);
		void navigate(
			{
				pathname:
					id === 'top'
						? R.teamsTop
						: id === 'favorites'
							? R.teamsFavorites
							: id === 'collection'
								? R.teamsCollection
								: id === 'battle'
									? R.teamsBattle
									: R.teams,
				search: `?${next.toString()}`,
			},
			toFight ? { state: TO_BATTLE } : {}
		);
	};

	const openFromTop = (team: RankedTeam) => {
		const next = new URLSearchParams();
		next.set('league', league);
		next.set('t', encodeTeam(team.members));
		void navigate({ pathname: R.teams, search: `?${next.toString()}` });
	};

	const leagueLabel = modeLabelLong(league, gl, leagues);
	const accent = modeColor(league);
	const verified = data.builder?.simulator.verified ?? true;

	// A cup's id from the link or the last visit: wait for the league list to confirm it (and give its CP cap) first.
	if (leaguePending) {
		return (
			<div className='r-shell r-tm'>
				<div className='r-tm-loading'>
					<span className='r-spinner' aria-hidden='true' />
					<p>{t('teams:page.loading')}</p>
				</div>
			</div>
		);
	}

	const leagueRow = (
		<div className='r-league-row r-tm-leagues'>
			<LeaguePicker
				items={leagueItems}
				activeId={league}
				onSelect={setLeague}
				ariaLabel={t('teams:page.leagueAria')}
				trailing={<CustomLeaguePicker activeId={league} onSelect={setLeague} />}
			/>
		</div>
	);

	return (
		<div
			className={
				tab === 'top' || tab === 'favorites' || tab === 'collection' ? 'r-shell r-tm' : 'r-shell r-shell--wide r-tm'
			}
			data-tab={tab}
		>
			<h1 className='r-page-title'>{t('teams:page.title')}</h1>

			<IconTabBar items={tabItems} activeId={tab} onSelect={goToTab} ariaLabel={t('teams:page.tabsAria')} />

			<div ref={panelRef}>
				{/* Best teams, Favorites and Battle carry the picker along themselves; elsewhere (and until they load) it sits here. */}
				{!(data.ready && (tab === 'top' || tab === 'favorites' || tab === 'battle')) && leagueRow}

				{data.failed && <p className='r-muted'>{t('teams:page.loadFailed')}</p>}
				{!data.failed && !data.ready && (
					<div className='r-tm-loading'>
						<span className='r-spinner' aria-hidden='true' />
						<p>{t('teams:page.loading')}</p>
					</div>
				)}

				{data.ready && tab === 'battle' && ctx && (
					<BattleView league={league} leagueLabel={leagueLabel} leagueRow={leagueRow} data={data} ctx={ctx} />
				)}

				{data.ready && tab === 'top' && (
					<TopTeams league={league} data={data} leagueRow={leagueRow} onOpen={openFromTop} />
				)}

				{data.ready && tab === 'favorites' && (
					<FavoriteTeams league={league} data={data} leagueRow={leagueRow} onOpen={openFromTop} />
				)}

				{data.ready && tab === 'collection' && (
					<PokemonCollection key={league} league={league} leagueLabel={leagueLabel} data={data} onOpen={openFromTop} />
				)}

				{data.ready && tab === 'builder' && restoring && (
					<div className='r-tm-loading'>
						<span className='r-spinner' aria-hidden='true' />
						<p>{t('teams:page.loading')}</p>
					</div>
				)}

				{data.ready && tab === 'builder' && !restoring && (
					<>
						<p className='r-tm-intro'>{t('teams:builder.intro', { league: leagueLabel })}</p>

						{!verified && (
							<p className='r-tm-banner' role='status'>
								{t('teams:builder.unverified')}
							</p>
						)}

						<TeamStage
							data={data}
							team={team}
							members={analysis?.members ?? []}
							roleOf={(i) => {
								const roles = analysis?.roles;
								if (!roles) return undefined;
								return (['lead', 'switch', 'closer'] as const).find((r) => roles.order[r] === i);
							}}
							onChangePokemon={setPickerFor}
							onMove={setMove}
							onBuild={setBuild}
							cpCap={LEAGUE_CP[league]}
							onRemove={removeMember}
							onSuggest={() => void suggestTeammates()}
							suggesting={suggesting}
						/>
						{pickerFor !== null && (
							<SlotPicker
								leagueLabel={leagueLabel}
								data={data}
								team={team}
								slot={pickerFor}
								onSetMember={setMember}
								onClose={() => setPickerFor(null)}
							/>
						)}

						{analysis && team.length === 3 && (parts ?? unreachable) && (
							<TeamMini
								invalid={unreachable}
								members={analysis.members}
								score={score}
								tier={tier}
								threatScore={evaluation?.threatScore}
								grades={{
									coverage: evaluation ? letterGrade(1200 - evaluation.threatScore, 680) : undefined,
									bulk: analysis.grades.bulk.grade,
									safety: analysis.grades.safety.grade,
									consistency: analysis.grades.consistency.grade,
								}}
								loading={simulating || stale}
								onChangePokemon={setPickerFor}
							/>
						)}

						{full && (
							<div className='r-tm-actions'>
								<FavoriteStar league={league} members={team} data={data} />
								<Link
									className='r-tm-btn'
									to={{
										pathname: R.teamsBattle,
										search: battleWith(league, encodeTeam(team)),
									}}
									state={TO_BATTLE}
								>
									{t('battle:team.fight')}
								</Link>
								<button type='button' className='r-tm-btn r-tm-btn--ghost' onClick={() => void copyLink()}>
									{copied ? t('teams:builder.copied') : t('teams:builder.copyLink')}
								</button>
								<button type='button' className='r-tm-btn r-tm-btn--ghost' onClick={() => replaceTeam([])}>
									{t('teams:builder.clear')}
								</button>
							</div>
						)}

						{team.length === 0 && <p className='r-tm-empty'>{t('teams:builder.emptyHint')}</p>}
						{team.length > 0 && team.length < 3 && (
							<p className='r-tm-empty'>{t('teams:builder.addMore', { n: 3 - team.length })}</p>
						)}
						{unreachable && team.length === 3 && <p className='r-tm-empty'>{t('teams:builder.scoresHidden')}</p>}

						{analysis && parts && full && (
							<>
								<ScoreHero
									score={score}
									tier={tier}
									parts={parts}
									simulating={simulating}
									stale={stale}
									accent={accent}
								/>

								<h2 className='r-section-h'>{t('teams:plan.heading')}</h2>
								<BattlePlan members={analysis.members} roles={analysis.roles} onChangePokemon={setPickerFor} />

								<h2 className='r-section-h'>{t('teams:threat.heading')}</h2>
								<div className='r-tm-duo'>
									<ThreatPanel
										evaluation={evaluation}
										members={analysis.members}
										gamemaster={data.gamemaster}
										stale={stale}
										loading={simulating}
										onChangePokemon={setPickerFor}
									/>
									{evaluation ? (
										<CoveragePanel
											evaluation={evaluation}
											members={analysis.members}
											gamemaster={data.gamemaster}
											stale={stale}
											onChangePokemon={setPickerFor}
										/>
									) : (
										<div className='r-tm-panel r-tm-loading'>
											<span className='r-spinner' aria-hidden='true' />
										</div>
									)}
								</div>
							</>
						)}

						{full && (rivalsQuery.data ?? rivalsQuery.isFetching) && (
							<>
								<h2 className='r-section-h'>{t('teams:rivals.heading')}</h2>
								<Rivals
									league={league}
									data={data}
									team={team}
									results={rivalsQuery.data}
									stale={rivalsQuery.isPlaceholderData}
								/>
							</>
						)}

						{analysis && full && (
							<>
								<h2 className='r-section-h'>{t('teams:typing.heading')}</h2>
								<TypeProfile
									members={analysis.members}
									defense={analysis.defense}
									offense={analysis.offense}
									onChangePokemon={setPickerFor}
								/>

								<h2 className='r-section-h'>{t('teams:stats.heading')}</h2>
								<StatsPanel league={league} analysis={analysis} threatScore={evaluation?.threatScore} />

								<h2 className='r-section-h'>{t('teams:warnings.heading')}</h2>
								<Warnings warnings={analysis.warnings} members={analysis.members} />
							</>
						)}

						{analysis && full && (
							<>
								<h2 className='r-section-h'>{t('teams:suggest.heading')}</h2>
								<Suggestions
									members={analysis.members}
									gamemaster={data.gamemaster}
									loading={!suggestionsQuery.data && !suggestionsQuery.isError}
									failed={suggestionsQuery.isError}
									upgrades={upgrades}
									onApply={(pick) =>
										// a Super Max Mega comes with its build for level 52; anyone else just takes the slot with the usual defaults
										pick.superMega
											? replaceTeam(team.map((slot, i) => (i === pick.slot ? pickToSlot(pick) : slot)))
											: setMember(pick.slot, pick.speciesId)
									}
								/>
							</>
						)}
					</>
				)}
			</div>
		</div>
	);
};

export default Teams;
