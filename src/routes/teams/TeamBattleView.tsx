import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import type { Sides } from '../../lib/battle-jobs';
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
	LINEUP_SIZE,
	type OpenLineup,
	recommendedFighter,
} from '../../lib/battle-link';
import { type Shields, winnerOf } from '../../lib/battle-sim';
import { Duel, lineUp } from '../../lib/battle-stage/duel';
import { cleanName } from '../../lib/format';
import { LEAGUE_CP } from '../../lib/league-caps';
import { TO_BATTLE } from '../../lib/nav';
import { SWITCH_TIME } from '../../lib/pvp-sim/battle';
import { encodeTeam, isBuddy, type TeamSlotDescriptor, withMove } from '../../lib/team-analysis';
import { applyBuild, type BuildChange } from '../../lib/team-build';
import {
	ActionButton,
	BattleSide,
	CopyLink,
	type Fighter,
	GridHead,
	HideIcon,
	type Lineups,
	OutcomeGrid,
	ShieldPicker,
	ShowIcon,
	ShuffleIcon,
	TeamLink,
} from './battle-parts';
import { BattleLobby, type Lobby } from './BattleLobby';
import { BattleStage } from './BattleStage';
import type { BattleViewProps } from './BattleView';
import { PhoneFrame } from './PhoneFrame';
import { SavedPokemon } from './SavedPokemon';
import { lastFought, lastLineups, lastTeamFor, rememberFought, rememberTeam } from './team-memory';
import { SlotPicker, TeamMemberEditor } from './TeamStage';
import { useBattleJob, useTouched } from './useBattles';
import { buildRulesOf, useFighters } from './useFighters';
import { useRandomTeam } from './useRandomTeam';
import { analyzeTeam } from './useTeamAnalysis';
import type { TeamsData } from './useTeamsData';

type Side = 0 | 1;
type Team = ReadonlyArray<TeamSlotDescriptor>;

/** The same numbers in every visit: the first opponent is always the same one. */
const fixed = () => {
	let seed = 29;
	return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
};

/** What the battles of one against one are fought with. */
const MATCHUP_SHIELDS: Shields = [1, 1];

const NOBODY: OpenLineup = Array.from({ length: LINEUP_SIZE }, () => undefined);
const isWhole = (team: OpenLineup): team is Team => team.every((slot) => slot !== undefined);

/** Both teams and the shields of an address, as text. Without any team in it they are those of this visit. */
const battleOf = (params: URLSearchParams, league: TeamLeague) => {
	const last = lastLineups.get(league);
	const remembered = params.has('a') || params.has('b') ? undefined : last;
	return {
		a: params.get('a') ?? last?.a,
		b: params.get('b') ?? remembered?.b,
		s: params.get('s') ?? remembered?.s ?? null,
	};
};
/** The player's team: the one of the address, or the last one they had. Nobody is put there for them. */
const ownTeam = (raw: string | null | undefined, league: TeamLeague, data: TeamsData): OpenLineup =>
	decodeLineup(raw, data) ??
	decodeOpenLineup(raw, data) ??
	decodeLineup(lastTeamFor(league), data) ??
	decodeLineup(lastFought(league, 'team'), data) ??
	NOBODY;

/**
 * A battle of three against three, as in the GO Battle League: the player's team against one they picked, or against one they only
 * get to see in the battle. Each Pokémon is changed on its own, in the team builder's cards. Who fights is in the URL. Without that the
 * player's is the team of this visit, or of the last one, and until there is one its places are open: nobody is put there for them.
 */
export const TeamBattleView = ({ league, leagueLabel, data, ctx, onPlayed }: BattleViewProps) => {
	const { t } = useTranslation(['battle', 'teams']);
	const { moveName, fighterOf } = useFighters(data, ctx);
	const [params, setParams] = useSearchParams();
	const cpCap = LEAGUE_CP[league];
	const drawTeam = useRandomTeam(league, data);

	const { a: rawA, b: rawB, s: rawShields } = battleOf(params, league);
	const shields = useMemo(() => decodeShields(rawShields), [rawShields]);
	const mine = useMemo(() => ownTeam(rawA, league, data), [rawA, data, league]);
	/** The player's team, once it is one. */
	const team = isWhole(mine) ? mine : undefined;
	/** It was picked just now, and isn't only the one from before: then it is theirs in the team builder too. */
	const chosen = useMemo(() => decodeLineup(params.get('a'), data) !== undefined, [params, data]);
	useEffect(() => {
		if (!team) return;
		rememberFought(league, 'team', encodeTeam(team));
		if (chosen) rememberTeam(league, encodeTeam(team));
	}, [chosen, league, team]);
	/** The opponents that were picked. */
	const picked = useMemo(() => decodeOpenLineup(rawB, data), [rawB, data]);

	/**
	 * Who stands in for the opponents that weren't picked. They are there to see, unless the player hid them: then they are a surprise,
	 * a new one every round, until they have been fought.
	 */
	const [round, setRound] = useState(() => {
		const hidden = lastLineups.get(league)?.hidden ?? false;
		return {
			rival: hidden ? drawTeam() : drawLineup(data, fixed()),
			n: 0,
			hidden,
			met: false,
		};
	});
	const nextRound = (n: number) => setRound({ rival: drawTeam(round.rival), n, hidden: true, met: false });
	const theirs = useMemo(() => fillLineup(picked, round.rival ?? [], data), [picked, round.rival, data]);
	const allPicked = !!picked?.every(Boolean);
	const secret = round.hidden && !allPicked;
	const known = !secret || round.met;

	/** Whose place the picker is open for. */
	const [pickerFor, setPickerFor] = useState<{ side: Side; slot: number }>();
	const touched = useTouched();
	const frameRef = useRef<HTMLDivElement>(null);
	const [reportSlot, setReportSlot] = useState<HTMLElement | null>(null);

	useEffect(() => {
		lastLineups.set(league, {
			a: mine.some(Boolean) ? encodeOpenLineup(mine) : null,
			b: picked ? encodeOpenLineup(picked) : null,
			s: encodeShields(shields),
			hidden: secret,
		});
	}, [league, mine, picked, shields, secret]);

	const members = useMemo(
		() =>
			[mine, theirs ?? []].map((side) => {
				const analyzed = analyzeTeam(
					league,
					ctx,
					data,
					side.filter((slot) => slot !== undefined)
				)?.members;
				// each in its place, whatever places are open
				return side.map((slot) => slot && analyzed?.find((m) => m.slot === slot));
			}),
		[league, ctx, data, mine, theirs]
	);
	const over = members.flat().flatMap((m) => (m && m.stats.cp > cpCap ? [m] : []));
	const fits = !!team && !!theirs && over.length === 0;
	const sides = useMemo((): Sides | undefined => (fits ? [team, theirs] : undefined), [team, theirs, fits]);
	const begun = useMemo(() => sides && lineUp(ctx, sides, shields), [ctx, sides, shields]);
	const game = { league, data, ctx };
	const fought = useBattleJob('teams', game, known ? sides : undefined, shields);
	const outcomes = useBattleJob('matchups', game, known ? sides : undefined, MATCHUP_SHIELDS);
	const log = fought ?? begun;

	if (!theirs) return null;

	const fighters: readonly [ReadonlyArray<Fighter | undefined>, ReadonlyArray<Fighter>] = [
		mine.map((slot, i) => slot && fighterOf(slot, members[0][i]?.stats.cp ?? 0)),
		theirs.map((slot, i) => fighterOf(slot, members[1][i]?.stats.cp ?? 0)),
	];
	const lineups: Lineups = [fighters[0].filter((fighter) => fighter !== undefined), fighters[1]];
	/** Both teams as far as the player knows them. */
	const shown: readonly [OpenLineup, OpenLineup] = [
		mine,
		known ? theirs : (picked ?? [undefined, undefined, undefined]),
	];
	const winner = fought ? winnerOf(fought) : null;

	const linkTo = (a: OpenLineup, b: OpenLineup | undefined, with_ = shields) =>
		new URLSearchParams({
			league,
			vs: '3',
			...(a.some(Boolean) ? { a: encodeOpenLineup(a) } : {}),
			...(b?.some(Boolean) ? { b: encodeOpenLineup(b) } : {}),
			...(encodeShields(with_) === encodeShields(DEFAULT_SHIELDS) ? {} : { s: encodeShields(with_) }),
		});
	/**
	 * The battle as it was last asked for. The address has every change at once, but the cards only once all of the page is drawn again, which
	 * takes a slow phone a second or more: a change made to what they show would undo the one before it.
	 */
	const asked = () => {
		const raw = battleOf(new URLSearchParams(window.location.search), league);
		return {
			a: raw.a === rawA ? mine : ownTeam(raw.a, league, data),
			b: raw.b === rawB ? picked : decodeOpenLineup(raw.b, data),
			s: decodeShields(raw.s),
		};
	};
	/** Changes some of the battle, and leaves the rest as it is. */
	const save = (change: Partial<ReturnType<typeof asked>>, now: Partial<typeof round> = {}) => {
		const { a, b, s } = { ...asked(), ...change };
		// (a fight that begins right away brings the phone into sight itself)
		if (!now.n) touched.hold();
		// the address only changes in a transition, and all of it has to change at once
		startTransition(() => {
			// changing a team or the rules is not asking to fight right away
			setRound((last) => ({ ...last, n: 0, ...now }));
			setParams(linkTo(a, b, s), { replace: true, preventScrollReset: true });
		});
	};
	const reveal = () => {
		touched.hold();
		setRound((now) => ({ ...now, n: 0, hidden: false }));
	};
	/** Hides the opponent, all but those that stay picked. */
	const hide = (keep?: OpenLineup) => {
		save({ b: keep }, { rival: drawTeam(round.rival), hidden: true, met: false });
	};
	/** Another opponent at random, there to see. */
	const drawRival = (n: number) => save({ b: drawTeam(theirs) }, { n, hidden: false, met: false });
	/** Draws another team for the player. */
	const drawMine = () => {
		const drawn = drawTeam(mine.filter((slot) => slot !== undefined));
		if (drawn) setTeam(0, drawn);
	};
	const setTeam = (side: Side, next: OpenLineup) => save(side === 0 ? { a: next } : { b: next });
	/** Changes a team by one of its cards: the Pokémon on it may have another place by now, or none. */
	const change = (
		side: Side,
		index: number,
		next: (team: OpenLineup, place: number) => OpenLineup | undefined
	): boolean => {
		const { a, b } = asked();
		const team = side === 0 ? a : known ? (fillLineup(b, round.rival ?? [], data) ?? theirs) : (b ?? NOBODY);
		const on = shown[side][index];
		const place = on ? team.findIndex((slot) => slot?.speciesId === on.speciesId) : index;
		const changed = place < 0 ? undefined : next(team, place);
		if (changed) setTeam(side, changed);
		return !!changed;
	};
	const setSlot = (side: Side, index: number, to: (now: TeamSlotDescriptor | undefined) => OpenLineup[number]) =>
		change(side, index, (team, place) => team.map((slot, i) => (i === place ? to(slot) : slot)));
	const setLead = (side: Side, index: number) =>
		change(side, index, (team, place) =>
			place > 0 ? [team[place], ...team.filter((_, i) => i !== place)] : undefined
		);
	const setBuild = (side: Side, index: number, build: BuildChange): boolean =>
		change(side, index, (team, at) => {
			// the others matter too: a team has one Best Buddy
			const present = team.flatMap((slot, place) => (slot ? [{ slot, place }] : []));
			const next = applyBuild(
				present.map(({ slot }) => slot),
				present.findIndex(({ place }) => place === at),
				build,
				buildRulesOf(data, cpCap)
			);
			return next && team.map((_, i) => next[present.findIndex(({ place }) => place === i)]);
		});
	const openMatchup = (i: number, j: number) => {
		if (!team) return;
		setParams(
			{ league, vs: '1', a: encodeFighter(team[i]), b: encodeFighter(theirs[j]), s: '1-1' },
			{ state: TO_BATTLE }
		);
	};

	const hideButton = (
		<ActionButton label={t('battle:team.hide')} onClick={() => hide()}>
			<HideIcon />
		</ActionButton>
	);
	const showButton = (
		<ActionButton label={t('battle:report.show')} onClick={reveal}>
			<ShowIcon />
		</ActionButton>
	);

	const randomButton = (
		<ActionButton label={t('battle:team.randomYours')} onClick={drawMine}>
			<ShuffleIcon />
		</ActionButton>
	);

	const titles = [t('battle:team.yours'), t('battle:team.rival')] as const;
	const lobby: Lobby = {
		league,
		leagueLabel,
		sides: [
			{
				title: titles[0],
				note: team ? undefined : t('battle:team.pickYours'),
				fighters: fighters[0],
				shields: shields[0],
				action: randomButton,
				onPick: (slot) => setPickerFor({ side: 0, slot }),
			},
			{
				title: titles[1],
				note: known || picked ? undefined : t('battle:team.randomized'),
				fighters: fighters[1].map((fighter, i) => (shown[1][i] ? fighter : undefined)),
				shields: shields[1],
				action: known ? hideButton : showButton,
				onPick: (slot) => setPickerFor({ side: 1, slot }),
			},
		],
	};

	const saved = { ...game, fighterOf };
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
						hint: t('battle:team.makeLead', { name: fighters[side][i]?.name }),
						onToggle: () => setLead(side, i),
					}
				}
				unknown={
					side === 1 && !known ? { title: t('battle:team.randomSlot'), action: t('battle:team.choose') } : undefined
				}
				// one that was picked among hidden ones can be hidden again
				onRemove={
					side === 1 && slot && round.hidden && !round.met
						? () => hide(asked().b?.map((other) => (other?.speciesId === slot.speciesId ? undefined : other)))
						: undefined
				}
				onChangePokemon={() => setPickerFor({ side, slot: i })}
				onMove={(moveIndex, moveId) =>
					setSlot(side, i, (now) => now && { ...now, moveset: withMove(now.moveset, moveIndex, moveId) })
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
			<div className='r-bt' onClickCapture={touched.onClickCapture}>
				{log && team ? (
					<BattleStage
						// another battle, or another opponent, starts from its own beginning
						key={`${encodeTeam(team)}|${encodeTeam(theirs)}|${encodeShields(shields)}|${round.n}`}
						battle={{
							log,
							winner,
							result: [t('battle:team.winsYours'), t('battle:team.winsRival'), t('battle:draw')][
								// about as long as what it will be
								fought ? (winner ?? 2) : 0
							],
						}}
						pending={known && !fought}
						secret={!known}
						hushed={secret}
						newDuel={() => new Duel(ctx, [team, theirs], shields)}
						onPlayed={(won) => {
							setRound((now) => ({ ...now, met: true }));
							onPlayed(won);
						}}
						// as hidden, or as much in sight, as the one before
						onNext={() => (secret ? nextRound(round.n + 1) : drawRival(round.n + 1))}
						teams={lineups}
						gamemaster={data.gamemaster}
						moveName={moveName}
						// asking for another opponent is asking to fight it
						fightNow={round.n > 0 && !round.met}
						frameRef={frameRef}
						lobby={lobby}
						reportSlot={reportSlot}
						onReveal={reveal}
					/>
				) : (
					<div className='r-bt-stage'>
						{/* the room over the phone is around it, as in a battle */}
						<div>
							<PhoneFrame lobby>
								<BattleLobby
									{...lobby}
									problems={over.map((m) =>
										t('battle:overCap', { name: cleanName(m.pokemon.speciesName), cap: cpCap })
									)}
								/>
							</PhoneFrame>
						</div>
					</div>
				)}

				<BattleSide
					side={0}
					title={titles[0]}
					action={
						<span className='r-bt-acts'>
							<SavedPokemon {...saved} compact team={mine} onTeam={(next) => setTeam(0, next)} />
							{randomButton}
							{team && <CopyLink search={() => linkTo(team, known ? theirs : picked)} />}
						</span>
					}
					after={team && <TeamLink league={league} team={encodeTeam(team)} fighters={lineups[0]} />}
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
							{(known || picked) && hideButton}
							{known ? (
								// another one with every click, there to see
								<ActionButton label={t('battle:team.secret')} onClick={() => drawRival(0)}>
									<ShuffleIcon />
								</ActionButton>
							) : (
								// a hidden one is a random one already
								showButton
							)}
						</span>
					}
				>
					{cards(1)}
				</BattleSide>

				<div className='r-bt-more'>
					{fits && known && (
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
						<ShieldPicker titles={titles} shields={shields} onPick={(next) => save({ s: next })} />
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
						if (slot) setSlot(pickerFor.side, pickerFor.slot, () => slot);
					}}
					onClose={() => setPickerFor(undefined)}
					tools={
						<SavedPokemon
							{...saved}
							team={shown[pickerFor.side]}
							place={pickerFor.slot}
							onTeam={(next) => {
								setTeam(pickerFor.side, next);
								setPickerFor(undefined);
							}}
						/>
					}
				/>
			)}
		</>
	);
};
