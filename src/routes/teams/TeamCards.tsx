import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { BuddyMark, SuperMegaMark } from '../../components/BuddyMark';
import { RankMedal } from '../../components/RankMedal';
import { ShadowMark } from '../../components/ShadowMark';
import { SpriteImg } from '../../components/Sprite';
import { useLanguage } from '../../contexts/language-context';
import type { IGamemasterPokemon } from '../../DTOs/IGamemasterPokemon';
import type { RankedTeam, TeamLeague } from '../../DTOs/ITeamBuilder';
import { useOptimalBuild } from '../../hooks/useOptimalBuild';
import { combatMetricNames } from '../../lib/combat-text';
import { cleanName, ordinal } from '../../lib/format';
import { bestIvsFor, LEAGUE_CP } from '../../lib/league-caps';
import {
	isBuddy,
	scoreTier,
	slotIdentityKey,
	type SlotIvs,
	TEAM_ROLES,
	type TeamSlotDescriptor,
	threatPart,
} from '../../lib/team-analysis';
import { buildHighlight } from '../../lib/team-build';
import { markStates, type StandInIdentities } from '../../lib/team-marks';
import { typeKey, typeVar } from '../../lib/types';
import { useMoves } from '../../queries/moves';
import { gameTypeDisplayTranslator } from '../../utils/GameTranslator';
import { translateMoveFromMoveId } from '../../utils/pokemon-helper';
import { FavoriteStar } from './FavoriteStar';
import { NotRecommendedMark } from './NotRecommendedMark';
import type { TeamsData } from './useTeamsData';

/** `unrated`: a card without scores (a long favorites list is not rated automatically); the score fields are then placeholders. */
type CardTeam = RankedTeam & { addedAt?: number; unrated?: boolean };

const teamKey = (team: RankedTeam) => team.members.map(slotIdentityKey).join('|');

/** The teams of a list that show their moves. The list keeps them: a card that scrolls away in a long one is gone, and comes back. */
const useOpenTeams = () => {
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
	const toggle = (team: RankedTeam) =>
		setOpen((now) => {
			const next = new Set(now);
			if (!next.delete(teamKey(team))) next.add(teamKey(team));
			return next;
		});
	return { isOpen: (team: RankedTeam) => open.has(teamKey(team)), toggle };
};

/**
 * The names of what the cards show, once for all of them (over the list, where a card is one line): the roles in play order, and the two
 * scores in the order the cards have them.
 */
export const TeamColumns = ({
	primary,
	favorites = false,
	unrated = false,
}: {
	primary: 'score' | 'threat';
	/** Favorites say when they were added instead of their place. */
	favorites?: boolean;
	unrated?: boolean;
}) => {
	const { t } = useTranslation(['teams', 'pokemonDetail']);
	const roles = combatMetricNames(t);
	const scores = [t('teams:score.heading'), t('teams:threat.shortLabel')];
	return (
		<div className='r-tm-board-cols'>
			<div data-added={favorites ? '' : undefined} data-unrated={unrated ? '' : undefined}>
				<span className='r-tm-board-members'>
					{TEAM_ROLES.map((role) => (
						<span key={role}>{roles[role]}</span>
					))}
				</span>
				{!unrated && (
					<span className='r-tm-board-score'>
						{(primary === 'score' ? scores : [...scores].reverse()).map((label, n) => (
							<span key={label} data-primary={n === 0 ? '' : undefined}>
								{label}
							</span>
						))}
					</span>
				)}
			</div>
		</div>
	);
};

/** The IVs (and pinned level) line of one member; red when pinned, unless it is what the Best Buddy setting makes optimal. */
const MemberBuild = ({
	pokemon,
	member,
	ivs,
	cpCap,
	title,
}: {
	pokemon: IGamemasterPokemon;
	member: TeamSlotDescriptor;
	ivs: SlotIvs;
	cpCap: number;
	title: string;
}) => {
	// A level that isn't pinned follows the cap, which is optimal by definition.
	const { ivsOptimal, levelOptimal } = useOptimalBuild(
		pokemon,
		ivs,
		member.level,
		{ buddy: isBuddy(member), superMega: !!member.superMega },
		cpCap
	);
	// The level is only worth stating when it's a deliberate one, not the level the cap gives anyway.
	const { showLevel, custom } = buildHighlight({
		ivsPicked: !!member.ivs,
		ivsOptimal,
		level: member.level,
		levelOptimal,
	});
	return (
		<span className='r-tm-board-ivs' data-custom={custom ? '' : undefined} title={title}>
			{ivs.join('/')}
			{showLevel && ` · L${member.level}`}
		</span>
	);
};

/**
 * One team of the list, in a line (two on a phone): its place, its three Pokémon in play order, its scores. Their moves are folded
 * away. `rank` is the team's place in the full ranking (a filtered list keeps the real places).
 */
export const TeamCard = ({
	team,
	rank,
	league,
	data,
	primary,
	onOpen,
	expanded,
	onToggle,
	showBuildDetails = false,
	nicknames,
	standIns,
}: {
	team: CardTeam;
	rank: number;
	league: TeamLeague;
	data: TeamsData;
	primary: 'score' | 'threat';
	onOpen: (team: RankedTeam) => void;
	/** Whether its moves are showing. */
	expanded: boolean;
	onToggle: (team: RankedTeam) => void;
	showBuildDetails?: boolean;
	/** Nickname per build, keyed by `slotIdentityKey` (species + moves + IVs + level). */
	nicknames?: Readonly<Record<string, string>>;
	/** Identities (`slotIdentityKey`) of the stand-ins a Best Buddy has in these combinations: they get a disabled crown. */
	standIns?: StandInIdentities;
}) => {
	const { t } = useTranslation(['teams']);
	const { currentGameLanguage: gl, currentLanguage } = useLanguage();
	const { moves } = useMoves();
	const movesId = useId();
	const showMemberDetails = showBuildDetails || team.addedAt !== undefined;

	// Each number is coloured by how good it is: the Team Score by its tier, the threat score (lower is better) by the tier
	// its 0–100 reading falls in.
	const metrics = [
		{
			label: t('teams:score.heading'),
			title: t('teams:top.teamScore'),
			value: team.score.toFixed(1),
			tier: team.tier,
		},
		{
			label: t('teams:threat.shortLabel'),
			title: t('teams:threat.scoreLabel'),
			value: String(team.threatScore),
			tier: scoreTier(threatPart(team.threatScore)),
		},
	];
	// the one the list is ordered by comes first, and is the one that stands out
	const ordered = primary === 'score' ? metrics : [...metrics].reverse();

	// Members come in the order they're played: lead, switch, closer.
	const members = team.members.flatMap((member, place) => {
		const p = data.gamemaster[member.speciesId];
		if (!p) return [];
		const recommended = data.rankList[member.speciesId]?.moveset;
		return [
			{
				key: `${member.speciesId}-${place}`,
				member,
				p,
				role: TEAM_ROLES[place],
				moves: member.moveset
					.filter((m) => m !== 'none')
					.map((id) => ({
						id,
						name: translateMoveFromMoveId(id, moves, gl),
						type: moves[id]?.type,
						// a build of one's own: the moves outside the recommended set are flagged
						unusual: showMemberDetails && !!recommended && !recommended.includes(id),
					})),
			},
		];
	});
	const typeName = (type: Parameters<typeof typeKey>[0]) =>
		gameTypeDisplayTranslator(typeKey(type), gl) || typeKey(type);

	// The card is not itself a button: it holds the favorite star, and a button can't hold a button.
	return (
		<div
			className='r-tm-board-card'
			data-added={team.addedAt !== undefined ? '' : undefined}
			data-unrated={team.unrated ? '' : undefined}
		>
			<button type='button' className='r-tm-board-open' aria-label={t('teams:top.open')} onClick={() => onOpen(team)} />
			{/* a favorite has no place in a ranking: it says when it was added */}
			{team.addedAt === undefined ? (
				<span className='r-tm-board-rank'>
					<RankMedal rank={rank} />
					{/* a medal says its place itself */}
					<span className={rank <= 3 ? 'r-tm-board-unseen' : undefined}>{ordinal(rank, currentLanguage)}</span>
					{team.rankChange ? (
						<span className='r-tm-board-delta' data-dir={team.rankChange > 0 ? 'up' : 'down'}>
							{team.rankChange > 0 ? '▲' : '▼'}
							{Math.abs(team.rankChange)}
						</span>
					) : null}
				</span>
			) : (
				<span className='r-tm-board-added'>
					{t('teams:favorites.added', { date: new Date(team.addedAt).toLocaleDateString(currentLanguage) })}
				</span>
			)}
			<span className='r-tm-board-members'>
				{members.map(({ key, member, p, role, moves: known }, i) => {
					const marks = markStates(member, standIns);
					const best = bestIvsFor(data.builder, member.speciesId, LEAGUE_CP[league]);
					const ivs = member.ivs ?? (best ? [best[1], best[2], best[3]] : undefined);
					const types = p.types.map(typeName).join(' · ');
					const name = nicknames?.[slotIdentityKey(member)] ?? cleanName(p.speciesName);
					return (
						<Fragment key={key}>
							{i > 0 && (
								<svg className='r-tm-board-arrow' viewBox='0 0 24 24' aria-hidden='true'>
									<path d='m9 5 7 7-7 7' />
								</svg>
							)}
							<span
								className='r-tm-board-member'
								data-role={role}
								style={{
									['--tc' as string]: typeVar(p.types[0]),
									['--tc2' as string]: typeVar(p.types[1] ?? p.types[0]),
								}}
							>
								<span className='r-tm-board-art'>
									{p.isShadow && <ShadowMark />}
									{marks.crown && <BuddyMark disabled={marks.crown === 'off'} />}
									{marks.superMega && <SuperMegaMark disabled={marks.superMega === 'off'} />}
									<SpriteImg pokemon={p} loading='lazy' />
								</span>
								<span className='r-tm-board-text'>
									<b className='r-tm-board-name' title={name}>
										{name}
									</b>
									<span className='r-tm-board-types' title={types}>
										{types}
									</span>
									{showMemberDetails && ivs && (
										<span className='r-tm-board-build'>
											<MemberBuild
												pokemon={p}
												member={member}
												ivs={ivs}
												cpCap={LEAGUE_CP[league]}
												title={t('teams:builder.ivs')}
											/>
											{/* folded away, the moves still say that there is something about them */}
											{!expanded && known.some((move) => move.unusual) && <NotRecommendedMark />}
										</span>
									)}
								</span>
							</span>
						</Fragment>
					);
				})}
			</span>
			{!team.unrated && (
				<span className='r-tm-board-score'>
					{ordered.map((metric, n) => (
						<span
							key={metric.label}
							className='r-tm-board-metric'
							data-primary={n === 0 ? '' : undefined}
							data-tier={metric.tier}
							title={metric.title}
						>
							<small>{metric.label}</small>
							<b>{metric.value}</b>
						</span>
					))}
				</span>
			)}
			<span className='r-tm-board-acts'>
				<FavoriteStar league={league} members={team.members} data={data} />
				<button
					type='button'
					className='r-tm-board-more'
					aria-expanded={expanded}
					aria-controls={movesId}
					aria-label={t('teams:builder.moveListAria')}
					title={t('teams:builder.moveListAria')}
					onClick={() => onToggle(team)}
				>
					<svg viewBox='0 0 24 24' aria-hidden='true'>
						<path d='m6 9.5 6 6 6-6' />
					</svg>
				</button>
			</span>
			{expanded && (
				<div className='r-tm-board-moves' id={movesId}>
					{members.map(({ key, moves: known }) => (
						<ul key={key}>
							{known.map(({ id, name, type, unusual }) => (
								<li key={id} style={type ? { ['--tc' as string]: typeVar(type) } : undefined}>
									{type && (
										<img
											src={`/images/types/${typeKey(type)}.png`}
											alt={typeName(type)}
											width={16}
											height={16}
											loading='lazy'
										/>
									)}
									<span>{name}</span>
									{unusual && <NotRecommendedMark />}
								</li>
							))}
						</ul>
					))}
				</div>
			)}
		</div>
	);
};

/**
 * A short list of rated teams as cards: the favorites. The whole card opens the team in the builder.
 */
export const TeamCards = ({
	teams,
	league,
	data,
	primary,
	onOpen,
}: {
	/** A team with `addedAt` (the favorites) also shows when it was added. */
	teams: ReadonlyArray<CardTeam>;
	league: TeamLeague;
	data: TeamsData;
	/** Which score is the big one. */
	primary: 'score' | 'threat';
	onOpen: (team: RankedTeam) => void;
}) => {
	const { isOpen, toggle } = useOpenTeams();
	return (
		<ol className='r-tm-board-list'>
			{teams.map((team, index) => (
				<li key={teamKey(team)} style={{ ['--i' as string]: Math.min(index, 12) }}>
					<TeamCard
						team={team}
						rank={index + 1}
						league={league}
						data={data}
						primary={primary}
						onOpen={onOpen}
						expanded={isOpen(team)}
						onToggle={toggle}
					/>
				</li>
			))}
		</ol>
	);
};

/**
 * The same cards for a list too long to mount at once: only the cards near the viewport exist. Each card is
 * measured, since its height depends on the width and on whether its moves show. `items` carry each team's real rank.
 */
export const VirtualTeamCards = ({
	items,
	league,
	data,
	primary,
	onOpen,
	showBuildDetails = false,
	nicknames,
	standIns,
}: {
	items: ReadonlyArray<{ team: RankedTeam; rank: number }>;
	league: TeamLeague;
	data: TeamsData;
	primary: 'score' | 'threat';
	onOpen: (team: RankedTeam) => void;
	showBuildDetails?: boolean;
	/** Nickname per build, keyed by `slotIdentityKey` (species + moves + IVs + level). */
	nicknames?: Readonly<Record<string, string>>;
	standIns?: StandInIdentities;
}) => {
	const { isOpen, toggle } = useOpenTeams();
	const listRef = useRef<HTMLDivElement>(null);
	const [scrollMargin, setScrollMargin] = useState(0);

	// The scroll margin follows anything above the list that changes height (the help panel opening, the intro wrapping).
	useLayoutEffect(() => {
		const el = listRef.current;
		if (!el) return;
		const measure = () => {
			const top = el.getBoundingClientRect().top + window.scrollY;
			setScrollMargin((prev) => (Math.abs(prev - top) < 1 ? prev : top));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		if (el.parentElement) ro.observe(el.parentElement);
		return () => ro.disconnect();
	}, []);

	const virt = useWindowVirtualizer({
		count: items.length,
		// a line on a wide page, two on a narrow one (see the container queries of the card)
		estimateSize: () => ((listRef.current?.clientWidth ?? 0) >= 880 ? 66 : 138),
		overscan: 8,
		scrollMargin,
		gap: 8,
	});

	return (
		<div ref={listRef} className='r-tm-board-vlist' role='list' style={{ height: virt.getTotalSize() }}>
			{virt.getVirtualItems().map((vi) => {
				const item = items[vi.index];
				if (!item) return null;
				return (
					<div
						key={vi.key}
						ref={virt.measureElement}
						data-index={vi.index}
						role='presentation'
						className='r-tm-board-vrow'
						style={{
							transform: `translateY(${vi.start - virt.options.scrollMargin}px)`,
						}}
					>
						<div role='listitem' className='r-tm-board-item'>
							<TeamCard
								team={item.team}
								rank={item.rank}
								league={league}
								data={data}
								primary={primary}
								onOpen={onOpen}
								expanded={isOpen(item.team)}
								onToggle={toggle}
								showBuildDetails={showBuildDetails}
								{...(nicknames ? { nicknames } : {})}
								{...(standIns ? { standIns } : {})}
							/>
						</div>
					</div>
				);
			})}
		</div>
	);
};
