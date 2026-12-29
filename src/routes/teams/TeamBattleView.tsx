import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
	decodeLineup,
	decodeOpenLineup,
	decodeShields,
	DEFAULT_SHIELDS,
	drawLineup,
	encodeFighter,
	encodeOpenLineup,
	encodeShields,
	fillLineup,
	type OpenLineup,
	recommendedFighter,
} from '../../lib/battle-link';
import { simulateBattle, winnerOf } from '../../lib/battle-sim';
import { Duel, lineUp, simulateTeams } from '../../lib/battle-stage/duel';
import { cleanName } from '../../lib/format';
import { LEAGUE_CP } from '../../lib/league-caps';
import { SWITCH_TIME } from '../../lib/pvp-sim/battle';
import { encodeTeam, isBuddy, type TeamSlotDescriptor, withMove } from '../../lib/team-analysis';
import { applyBuild, type BuildChange } from '../../lib/team-build';
import {
	BattleSide,
	CopyLink,
	GridHead,
	HideIcon,
	type Lineups,
	OutcomeGrid,
	ShieldPicker,
	TeamLink,
} from './battle-parts';
import { BattleLobby, type Lobby } from './BattleLobby';
import { BattleStage } from './BattleStage';
import type { BattleViewProps } from './BattleView';
import { PhoneFrame } from './PhoneFrame';
import { lastLineups, lastTeamFor, rememberTeam } from './team-memory';
import { SlotPicker, TeamMemberEditor } from './TeamStage';
import { buildRulesOf, useFighters } from './useFighters';
import { analyzeTeam } from './useTeamAnalysis';

type Side = 0 | 1;
type Team = ReadonlyArray<TeamSlotDescriptor>;

/** The same numbers in every visit: whoever has no team of their own yet, or no opponent, starts with the same one. */
const fixed = (start = 7) => {
	let seed = start;
	return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
};

/**
 * A battle of three against three, as in the GO Battle League: the player's team against one they picked, or against one they only
 * get to see in the battle. Each Pokémon is changed on its own, in the team builder's cards. Who fights is in the URL.
 */
export const TeamBattleView = ({ league, leagueLabel, data, ctx, onPlayed }: BattleViewProps) => {
	const { t } = useTranslation(['battle', 'teams']);
	const { moveName, fighterOf } = useFighters(data, ctx);
	const [params, setParams] = useSearchParams();
	const cpCap = LEAGUE_CP[league];

	const remembered = params.has('a') || params.has('b') ? undefined : lastLineups.get(league);
	const rawA = params.get('a') ?? remembered?.a;
	const rawB = params.get('b') ?? remembered?.b;
	const rawShields = params.get('s') ?? remembered?.s ?? null;
	const shields = useMemo(() => decodeShields(rawShields), [rawShields]);
	const mine = useMemo(
		() => decodeLineup(rawA, data) ?? decodeLineup(lastTeamFor(league), data) ?? drawLineup(data, fixed()),
		[rawA, data, league]
	);
	/** The player's team was picked, and is not just there to have one: then it is theirs in the team builder too. */
	const chosen = useMemo(() => decodeLineup(params.get('a'), data) !== undefined, [params, data]);
	useEffect(() => {
		if (chosen && mine) rememberTeam(league, encodeTeam(mine));
	}, [chosen, league, mine]);
	/** The opponents that were picked. */
	const picked = useMemo(() => decodeOpenLineup(rawB, data), [rawB, data]);

	/**
	 * Who stands in for the opponents that weren't picked. They are there to see, unless the player hid them: then they are a surprise,
	 * a new one every round, until they have been fought.
	 */
	const [round, setRound] = useState(() => {
		const hidden = lastLineups.get(league)?.hidden ?? false;
		return {
			rival: drawLineup(data, hidden ? Math.random : fixed(29)),
			n: 0,
			hidden,
			met: false,
		};
	});
	const nextRound = (n: number) =>
		setRound((now) => ({ rival: drawLineup(data, Math.random, now.rival), n, hidden: true, met: false }));
	const theirs = useMemo(() => fillLineup(picked, round.rival ?? [], data), [picked, round.rival, data]);
	const allPicked = !!picked?.every(Boolean);
	const secret = round.hidden && !allPicked;
	const known = !secret || round.met;

	/** Whose place the picker is open for. */
	const [pickerFor, setPickerFor] = useState<{ side: Side; slot: number }>();
	const frameRef = useRef<HTMLDivElement>(null);
	const [reportSlot, setReportSlot] = useState<HTMLElement | null>(null);

	useEffect(() => {
		if (!mine) return;
		lastLineups.set(league, {
			a: encodeTeam(mine),
			b: picked ? encodeOpenLineup(picked) : null,
			s: encodeShields(shields),
			hidden: secret,
		});
	}, [league, mine, picked, shields, secret]);

	const members = useMemo(
		() => [mine, theirs].map((team) => (team ? (analyzeTeam(league, ctx, data, team)?.members ?? []) : [])),
		[league, ctx, data, mine, theirs]
	);
	const over = members.flat().filter((m) => m.stats.cp > cpCap);
	const fits = !!mine && !!theirs && over.length === 0;
	const log = useMemo(
		() => (fits ? (known ? simulateTeams : lineUp)(ctx, [mine, theirs], shields) : undefined),
		[ctx, mine, theirs, fits, known, shields]
	);
	const outcomes = useMemo(
		() => (fits && known ? mine.map((a) => theirs.map((b) => simulateBattle(ctx, [a, b], [1, 1]))) : undefined),
		[ctx, mine, theirs, fits, known]
	);

	if (!mine || !theirs) return null;

	const lineups: Lineups = [
		mine.map((slot, i) => fighterOf(slot, members[0][i]?.stats.cp ?? 0)),
		theirs.map((slot, i) => fighterOf(slot, members[1][i]?.stats.cp ?? 0)),
	];
	/** Both teams as far as the player knows them. */
	const shown: readonly [OpenLineup, OpenLineup] = [
		mine,
		known ? theirs : (picked ?? [undefined, undefined, undefined]),
	];
	const winner = log && known ? winnerOf(log) : null;

	const linkTo = (a: Team, b: OpenLineup | undefined, with_ = shields) =>
		new URLSearchParams({
			league,
			vs: '3',
			a: encodeTeam(a),
			...(b?.some(Boolean) ? { b: encodeOpenLineup(b) } : {}),
			...(encodeShields(with_) === encodeShields(DEFAULT_SHIELDS) ? {} : { s: encodeShields(with_) }),
		});
	const save = (a: Team, b: OpenLineup | undefined, with_ = shields) => {
		// changing a team or the rules is not asking to fight right away
		setRound((now) => ({ ...now, n: 0 }));
		setParams(linkTo(a, b, with_), { replace: true, preventScrollReset: true });
	};
	/** Hides the opponent, all but those that stay picked. */
	const hide = (keep?: OpenLineup) => {
		save(mine, keep);
		nextRound(0);
	};
	const setTeam = (side: Side, team: OpenLineup) =>
		side === 0
			? save(
					team.filter((slot) => slot !== undefined),
					picked
				)
			: save(mine, team);
	const setSlot = (side: Side, index: number, slot: TeamSlotDescriptor) =>
		setTeam(
			side,
			shown[side].map((s, i) => (i === index ? slot : s))
		);
	const setBuild = (side: Side, index: number, build: BuildChange): boolean => {
		// the others matter too: a team has one Best Buddy
		const present = shown[side].flatMap((slot, place) => (slot ? [{ slot, place }] : []));
		const next = applyBuild(
			present.map(({ slot }) => slot),
			present.findIndex(({ place }) => place === index),
			build,
			buildRulesOf(data, cpCap)
		);
		if (!next) return false;
		setTeam(
			side,
			shown[side].map((_, i) => next[present.findIndex(({ place }) => place === i)])
		);
		return true;
	};
	const openMatchup = (i: number, j: number) => {
		setParams({ league, vs: '1', a: encodeFighter(mine[i]), b: encodeFighter(theirs[j]), s: '1-1' });
		window.scrollTo({ top: 0 });
	};

	const titles = [t('battle:team.yours'), t('battle:team.rival')] as const;
	const lobby: Lobby = {
		league,
		leagueLabel,
		sides: [
			{
				title: titles[0],
				fighters: lineups[0],
				shields: shields[0],
				onPick: (slot) => setPickerFor({ side: 0, slot }),
			},
			{
				title: known || picked ? titles[1] : t('battle:team.secret'),
				fighters: lineups[1].map((fighter, i) => (shown[1][i] ? fighter : undefined)),
				shields: shields[1],
				onPick: (slot) => setPickerFor({ side: 1, slot }),
			},
		],
	};

	const cards = (side: Side) =>
		shown[side].map((slot, i) => (
			<TeamMemberEditor
				key={slot?.speciesId ?? i}
				index={i}
				member={slot && members[side][i]}
				pokemon={slot && data.gamemaster[slot.speciesId]}
				data={data}
				role={undefined}
				cpCap={cpCap}
				buddyTaken={shown[side].some((other, k) => k !== i && !!other && isBuddy(other))}
				lead={
					slot && {
						on: i === 0,
						label: t('battle:team.lead'),
						hint: t('battle:team.makeLead', { name: lineups[side][i].name }),
						onToggle: () => {
							if (i > 0) setTeam(side, [slot, ...shown[side].filter((_, k) => k !== i)]);
						},
					}
				}
				unknown={side === 1 && !known ? t('battle:team.choose') : undefined}
				// one that was picked among hidden ones can be hidden again
				onRemove={
					side === 1 && slot && round.hidden && !round.met
						? () => hide(shown[1].map((other, k) => (k === i ? undefined : other)))
						: undefined
				}
				onChangePokemon={() => setPickerFor({ side, slot: i })}
				onMove={(moveIndex, moveId) =>
					slot && setSlot(side, i, { ...slot, moveset: withMove(slot.moveset, moveIndex, moveId) })
				}
				onBuild={(_, build) => setBuild(side, i, build)}
			/>
		));

	// the picker only has to know who else is there
	const others = pickerFor ? shown[pickerFor.side].filter((_, i) => i !== pickerFor.slot) : [];
	const pickerTeam = pickerFor
		? [...others, shown[pickerFor.side][pickerFor.slot]].filter((slot) => slot !== undefined)
		: [];

	return (
		<>
			<div className='r-bt'>
				{log ? (
					<BattleStage
						// another battle, or another opponent, starts from its own beginning
						key={`${encodeTeam(mine)}|${encodeTeam(theirs)}|${encodeShields(shields)}|${round.n}`}
						battle={{
							log,
							winner,
							result: [t('battle:team.winsYours'), t('battle:team.winsRival'), t('battle:draw')][winner ?? 2],
						}}
						secret={!known}
						unannounced={secret}
						newDuel={() => new Duel(ctx, [mine, theirs], shields)}
						onPlayed={(won) => {
							setRound((now) => ({ ...now, met: true }));
							onPlayed(won);
						}}
						{...(secret ? { onNext: () => nextRound(round.n + 1) } : {})}
						teams={lineups}
						gamemaster={data.gamemaster}
						moveName={moveName}
						// asking for another opponent is asking to fight it
						fightNow={round.n > 0 && !round.met}
						frameRef={frameRef}
						lobby={lobby}
						reportSlot={reportSlot}
						onReveal={() => setRound((now) => ({ ...now, n: 0, hidden: false }))}
					/>
				) : (
					<div className='r-bt-stage'>
						<PhoneFrame lobby>
							<BattleLobby
								{...lobby}
								problems={over.map((m) => t('battle:overCap', { name: cleanName(m.pokemon.speciesName), cap: cpCap }))}
							/>
						</PhoneFrame>
					</div>
				)}

				<BattleSide
					side={0}
					title={titles[0]}
					action={<CopyLink search={() => linkTo(mine, known ? theirs : picked)} />}
					after={<TeamLink league={league} team={encodeTeam(mine)} fighters={lineups[0]} />}
				>
					{cards(0)}
				</BattleSide>
				<BattleSide
					side={1}
					title={titles[1]}
					after={
						known ? (
							<TeamLink league={league} team={encodeTeam(theirs)} fighters={lineups[1]} />
						) : (
							<p className='r-bt-hint'>{t('battle:team.secretHint')}</p>
						)
					}
					action={
						<span className='r-bt-acts'>
							{(known || picked) && (
								<button
									type='button'
									className='r-tm-btn r-tm-btn--ghost r-bt-hide'
									aria-label={t('battle:team.hide')}
									title={t('battle:team.hide')}
									onClick={() => hide()}
								>
									<HideIcon />
									<span>{t('battle:team.hideShort')}</span>
								</button>
							)}
							{/* another one with every click, there to see */}
							<button
								type='button'
								className='r-tm-btn r-tm-btn--ghost'
								onClick={() => {
									save(mine, drawLineup(data, Math.random, theirs));
									setRound((now) => ({ ...now, hidden: false }));
								}}
							>
								{t('battle:team.secret')}
							</button>
						</span>
					}
				>
					{cards(1)}
				</BattleSide>

				<div className='r-bt-more'>
					{outcomes && (
						<section className='r-tm-panel'>
							<h2 className='r-bt-h'>{t('battle:team.matchups')}</h2>
							<p className='r-bt-hint'>{t('battle:team.matchupsHint')}</p>
							<OutcomeGrid
								heads={[
									lineups[0].map((f) => <GridHead key={f.name} fighter={f} />),
									lineups[1].map((f) => <GridHead key={f.name} fighter={f} />),
								]}
								outcomes={outcomes}
								fightersOf={(i, j) => [lineups[0][i], lineups[1][j]]}
								labelOf={(i, j) => `${lineups[0][i].name} – ${lineups[1][j].name}`}
								onPick={openMatchup}
							/>
						</section>
					)}
					<section className='r-tm-panel r-bt-rules'>
						<h2 className='r-bt-h'>{t('battle:team.rulesHeading')}</h2>
						<ShieldPicker titles={titles} shields={shields} onPick={(next) => save(mine, picked, next)} />
						<p className='r-bt-text'>{t('battle:team.shields')}</p>
						<p className='r-bt-text'>{t('battle:team.rules', { seconds: SWITCH_TIME / 1000 })}</p>
					</section>
				</div>
				<div className='r-bt-report-slot' ref={setReportSlot} />
			</div>

			{pickerFor && (
				<SlotPicker
					leagueLabel={leagueLabel}
					data={data}
					team={pickerTeam}
					slot={others.filter(Boolean).length}
					onSetMember={(_, speciesId) => {
						const slot = recommendedFighter(speciesId, data);
						if (slot) setSlot(pickerFor.side, pickerFor.slot, slot);
					}}
					onClose={() => setPickerFor(undefined)}
				/>
			)}
		</>
	);
};
