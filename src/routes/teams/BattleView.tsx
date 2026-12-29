import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import {
	decodeFighter,
	decodeShields,
	defaultFighter,
	encodeFighter,
	encodeShields,
	recommendedFighter,
} from '../../lib/battle-link';
import {
	matchupReport,
	recordBattle,
	SHIELD_COUNTS,
	shieldMatrix,
	type Shields,
	type SideReport,
	type Winner,
} from '../../lib/battle-sim';
import { Duel } from '../../lib/battle-stage/duel';
import { cleanName } from '../../lib/format';
import { LEAGUE_CP } from '../../lib/league-caps';
import type { SimContext } from '../../lib/pvp-sim/types';
import { type TeamSlotDescriptor, withMove } from '../../lib/team-analysis';
import { applyBuild, type BuildChange } from '../../lib/team-build';
import {
	BattleSide,
	CopyLink,
	type Fighter,
	GridHead,
	MoveTypeIcon,
	OutcomeGrid,
	plainName,
	ShieldPips,
} from './battle-parts';
import { useBattleRecord } from './battle-record';
import { BattleLobby, type Lobby } from './BattleLobby';
import { BattleStage } from './BattleStage';
import { PhoneFrame } from './PhoneFrame';
import { TeamBattleView } from './TeamBattleView';
import { SlotPicker, TeamMemberEditor } from './TeamStage';
import { buildRulesOf, useFighters } from './useFighters';
import { analyzeTeam } from './useTeamAnalysis';
import type { TeamsData } from './useTeamsData';

type Side = 0 | 1;
type Slots = readonly [TeamSlotDescriptor, TeamSlotDescriptor];

export interface BattleViewProps {
	league: TeamLeague;
	leagueLabel: string;
	data: TeamsData;
	ctx: SimContext;
	/** When the player has fought a battle to the end. */
	onPlayed: (winner: Winner) => void;
}

/** The battle last looked at in each league, for as long as the site stays open: the other Teams tabs don't carry it in their links. */
const lastBattles = new Map<TeamLeague, { a: string | null; b: string | null; s: string | null }>();

/** The numbers of shields, along both sides of their table. */
const SHIELD_HEADS = SHIELD_COUNTS.map((n) => <ShieldPips key={n} count={n} />);

/** What one side's moves do to the other. */
const MoveTable = ({ fast, charged, moveName }: SideReport & { moveName: (moveId: string) => string }) => {
	const { t } = useTranslation(['battle', 'pokemonDetail']);
	const kinds = [
		{ name: t('pokemonDetail:moves.fastMoves'), moves: [fast] },
		{ name: t('pokemonDetail:moves.chargedMoves'), moves: charged },
	];
	return (
		<table className='r-bt-moves'>
			<thead>
				<tr>
					<td />
					<th scope='col'>{t('battle:moves.damage')}</th>
					<th scope='col'>% {t('pokemonDetail:hero.stats.hp')}</th>
					<th scope='col'>{t('battle:moves.fastNeeded')}</th>
				</tr>
			</thead>
			{kinds.map(({ name, moves }) => (
				<tbody key={name}>
					<tr>
						<th scope='rowgroup' colSpan={4}>
							{name}
						</th>
					</tr>
					{moves.map((m) => (
						<tr key={m.moveId}>
							<th scope='row'>
								<span>
									<MoveTypeIcon type={m.type} />
									{moveName(m.moveId)}
								</span>
							</th>
							<td>{m.damage}</td>
							<td>{Math.round(m.share * 100)}%</td>
							<td>{m.fastMoves && m.fastMoves.length > 0 ? m.fastMoves.join(' · ') : '–'}</td>
						</tr>
					))}
				</tbody>
			))}
		</table>
	);
};
/** One Pokémon against another in a league: who wins and how, under any number of shields. The whole battle is in the URL. */
const SingleBattleView = ({ league, leagueLabel, data, ctx, onPlayed }: BattleViewProps) => {
	const { t } = useTranslation(['battle', 'teams']);
	const { moveName, fighterOf } = useFighters(data, ctx);
	const [params, setParams] = useSearchParams();
	const [pickerFor, setPickerFor] = useState<Side | null>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const [reportSlot, setReportSlot] = useState<HTMLElement | null>(null);

	const cpCap = LEAGUE_CP[league];

	// A link that names nobody goes back to the battle last looked at in this league.
	const remembered = params.has('a') || params.has('b') ? undefined : lastBattles.get(league);
	const rawA = params.get('a') ?? remembered?.a ?? null;
	const rawB = params.get('b') ?? remembered?.b ?? null;
	const rawShields = params.get('s') ?? remembered?.s ?? null;

	const slots = useMemo((): Slots | undefined => {
		const givenA = decodeFighter(rawA, data);
		const givenB = decodeFighter(rawB, data);
		const a = givenA ?? defaultFighter(data, givenB?.speciesId);
		const b = givenB ?? defaultFighter(data, a?.speciesId);
		return a && b ? [a, b] : undefined;
	}, [rawA, rawB, data]);
	const shields = useMemo(() => decodeShields(rawShields), [rawShields]);

	// …and says so in the address, so that everything else that reads it (the league picker) finds the two Pokémon there.
	useEffect(() => {
		if (!remembered) return;
		setParams(
			(now) => {
				const next = new URLSearchParams(now);
				for (const [key, value] of Object.entries(remembered)) if (value) next.set(key, value);
				return next;
			},
			{ replace: true, preventScrollReset: true }
		);
	}, [remembered, setParams]);
	useEffect(() => {
		if (rawA || rawB) lastBattles.set(league, { a: rawA, b: rawB, s: rawShields });
	}, [league, rawA, rawB, rawShields]);

	const members = useMemo(
		() => slots?.map((slot) => analyzeTeam(league, ctx, data, [slot])?.members[0]),
		[league, ctx, data, slots]
	);
	const over = members?.filter((m) => m && m.stats.cp > cpCap) ?? [];
	const fits = !!slots && over.length === 0;
	const matrix = useMemo(() => (fits ? shieldMatrix(ctx, slots) : undefined), [ctx, slots, fits]);
	const report = useMemo(() => (fits ? matchupReport(ctx, slots) : undefined), [ctx, slots, fits]);
	const battle = useMemo(() => (fits ? recordBattle(ctx, slots, shields) : undefined), [ctx, slots, fits, shields]);

	if (!slots) return null;

	const linkTo = (who: Slots, with_: Shields) =>
		new URLSearchParams({
			league,
			vs: '1',
			a: encodeFighter(who[0]),
			b: encodeFighter(who[1]),
			s: encodeShields(with_),
		});
	const save = (next: Slots, nextShields = shields) =>
		setParams(linkTo(next, nextShields), { replace: true, preventScrollReset: true });
	const setSlot = (side: Side, slot: TeamSlotDescriptor) => save(side === 0 ? [slot, slots[1]] : [slots[0], slot]);
	const setBuild = (side: Side, build: BuildChange): boolean => {
		const next = applyBuild([slots[side]], 0, build, buildRulesOf(data, cpCap));
		if (!next) return false;
		setSlot(side, next[0]);
		return true;
	};

	const fighters: readonly [Fighter, Fighter] = [
		fighterOf(slots[0], members?.[0]?.stats.cp ?? 0),
		fighterOf(slots[1], members?.[1]?.stats.cp ?? 0),
	];

	const wonByFirst = matrix?.flat().filter((o) => o.winner === 0).length ?? 0;
	const winner = battle?.outcome.winner ?? null;
	/** By PvPoke's own rules. */
	const rated = matrix?.[shields[0]][shields[1]];
	const twins = fighters[0].name === fighters[1].name;
	const result =
		winner === null
			? t('battle:draw')
			: !twins
				? t('battle:wins', { name: plainName(fighters[winner]) })
				: winner === 0
					? t('battle:report.winsYours', { name: plainName(fighters[0]) })
					: t('battle:report.winsRival', { name: plainName(fighters[1]) });

	const titles = [t('battle:yourPokemon'), t('battle:team.rival')] as const;
	const lobby: Lobby = {
		league,
		leagueLabel,
		sides: [
			{ title: titles[0], fighters: [fighters[0]], shields: shields[0], onPick: () => setPickerFor(0) },
			{ title: titles[1], fighters: [fighters[1]], shields: shields[1], onPick: () => setPickerFor(1) },
		],
	};

	return (
		<>
			<div className='r-bt'>
				{battle ? (
					<BattleStage
						// another battle starts from its own beginning, not from where the last one was left
						key={`${slots.map(encodeFighter).join('|')}|${encodeShields(shields)}`}
						battle={{ log: battle.log, winner, result }}
						onPlayed={onPlayed}
						newDuel={() => new Duel(ctx, [[slots[0]], [slots[1]]], shields)}
						teams={[[fighters[0]], [fighters[1]]]}
						gamemaster={data.gamemaster}
						moveName={moveName}
						frameRef={frameRef}
						lobby={lobby}
						reportSlot={reportSlot}
						facts={
							rated?.winner === null && (
								<dl className='r-bt-facts'>
									<div>
										<dt>{t('battle:report.even')}</dt>
										<dd>{winner === null ? t('battle:report.tied') : t('battle:report.toss')}</dd>
									</div>
								</dl>
							)
						}
					/>
				) : (
					<div className='r-bt-stage'>
						<PhoneFrame lobby>
							<BattleLobby
								{...lobby}
								problems={over.flatMap((m) =>
									m ? [t('battle:overCap', { name: cleanName(m.pokemon.speciesName), cap: cpCap })] : []
								)}
							/>
						</PhoneFrame>
					</div>
				)}

				{([0, 1] as const).map((side) => (
					<BattleSide
						key={side}
						side={side}
						title={titles[side]}
						action={
							side === 0 ? (
								<CopyLink search={() => linkTo(slots, shields)} />
							) : (
								<button
									type='button'
									className='r-tm-btn r-tm-btn--ghost'
									onClick={() => save([slots[1], slots[0]], [shields[1], shields[0]])}
								>
									{t('battle:swap')}
								</button>
							)
						}
						after={
							report && (
								<section className='r-tm-panel'>
									<h3 className='r-bt-h'>{t('battle:moves.heading')}</h3>
									<MoveTable {...report.sides[side]} moveName={moveName} />
								</section>
							)
						}
					>
						<TeamMemberEditor
							index={side}
							member={members?.[side]}
							pokemon={fighters[side].pokemon}
							data={data}
							role={undefined}
							cpCap={cpCap}
							onChangePokemon={() => setPickerFor(side)}
							onMove={(moveIndex, moveId) =>
								setSlot(side, { ...slots[side], moveset: withMove(slots[side].moveset, moveIndex, moveId) })
							}
							onBuild={(_, build) => setBuild(side, build)}
						/>
					</BattleSide>
				))}

				{matrix && report && (
					<div className='r-bt-more'>
						<section className='r-tm-panel r-bt-rules'>
							<h2 className='r-bt-h'>{t('battle:scenarios.heading')}</h2>
							<p className='r-bt-hint'>{t('battle:scenarios.hint')}</p>
							<OutcomeGrid
								titles={[<GridHead key={0} fighter={fighters[0]} />, <GridHead key={1} fighter={fighters[1]} />]}
								heads={[SHIELD_HEADS, SHIELD_HEADS]}
								outcomes={matrix}
								fightersOf={() => fighters}
								labelOf={(first, second) => `${first}–${second}`}
								isPicked={(first, second) => shields[0] === first && shields[1] === second}
								onPick={(first, second) => save(slots, [SHIELD_COUNTS[first], SHIELD_COUNTS[second]])}
							/>
							<p className='r-bt-tally'>{t('battle:scenarios.tally', { name: fighters[0].name, n: wonByFirst })}</p>
							<p className='r-bt-hint'>
								{report.priority === null
									? t('battle:moves.priorityTie')
									: t('battle:moves.priority', { name: fighters[report.priority].name })}
							</p>
						</section>
					</div>
				)}
				<div className='r-bt-report-slot' ref={setReportSlot} />
			</div>

			{pickerFor !== null && (
				// one at a time: unlike a team, a battle can be a Pokémon against itself
				<SlotPicker
					leagueLabel={leagueLabel}
					data={data}
					team={[slots[pickerFor]]}
					slot={0}
					onSetMember={(_, speciesId) => {
						const slot = recommendedFighter(speciesId, data);
						if (slot) setSlot(pickerFor, slot);
					}}
					onClose={() => setPickerFor(null)}
				/>
			)}
		</>
	);
};

const FORMATS = ['3', '1'] as const;
type Format = (typeof FORMATS)[number];
/** The kind of battle last looked at, for the links that don't say. */
let lastFormat: Format = '3';

/** The Battle tab: a whole team against another one, or one Pokémon against another. */
export const BattleView = ({ leagueRow, ...rest }: Omit<BattleViewProps, 'onPlayed'> & { leagueRow: ReactNode }) => {
	const { t } = useTranslation('battle');
	const { record, count, reset, undo } = useBattleRecord();
	const props = { ...rest, onPlayed: count };
	const [params, setParams] = useSearchParams();
	const vs = params.get('vs');
	const format: Format = vs === '1' || vs === '3' ? vs : params.has('a') || params.has('b') ? '1' : lastFormat;
	useEffect(() => {
		lastFormat = format;
	}, [format]);
	const choose = (next: Format) =>
		setParams({ league: props.league, vs: next }, { replace: true, preventScrollReset: true });

	return (
		<>
			<div className='r-bt-bar'>
				{leagueRow}
				<div className='r-bt-record' role='group' aria-label={t('battle:record.label')}>
					<span>
						{t('battle:record.won')} <b>{record.won}</b>
					</span>
					<span>
						{t('battle:record.lost')} <b>{record.lost}</b>
					</span>
					{undo ? (
						<button type='button' onClick={undo}>
							{t('battle:record.undo')}
						</button>
					) : (
						record.won + record.lost > 0 && (
							<button type='button' onClick={reset}>
								{t('battle:record.reset')}
							</button>
						)
					)}
				</div>
				<div className='r-seg r-bt-format' role='group' aria-label={t('battle:mode.label')}>
					{FORMATS.map((f) => (
						<button
							key={f}
							type='button'
							data-active={format === f}
							aria-pressed={format === f}
							onClick={() => choose(f)}
						>
							{f === '1' ? t('battle:mode.single') : t('battle:mode.team')}
						</button>
					))}
				</div>
			</div>
			<p className='r-tm-intro'>
				{format === '1'
					? t('battle:intro', { league: props.leagueLabel })
					: t('battle:team.intro', { league: props.leagueLabel })}
			</p>
			{!(props.data.builder?.simulator.verified ?? true) && (
				<p className='r-tm-banner' role='status'>
					{t('battle:unverified')}
				</p>
			)}
			{format === '1' ? <SingleBattleView {...props} /> : <TeamBattleView key={props.league} {...props} />}
		</>
	);
};
