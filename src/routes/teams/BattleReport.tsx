import { memo, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShadowMark } from '../../components/ShadowMark';
import { SpriteImg } from '../../components/Sprite';
import {
	atOnce,
	type BattleStory,
	frameAt,
	type Mark,
	marksOf,
	type Moment,
	momentsOf,
	placeInRow,
	type Stint,
	tellBattle,
	ticksOf,
} from '../../lib/battle-report';
import { ratingsOf, turnClock, type Winner } from '../../lib/battle-sim';
import type { StageText } from '../../lib/battle-stage/stage';
import type { BattleLog } from '../../lib/pvp-sim/battle';
import {
	Fallen,
	type Fighter,
	FormIcon,
	FormImg,
	type Lineups,
	MoveTypeIcon,
	plainName,
	PlayIcon,
	Score,
	ShieldIcon,
	SwitchIcon,
	TrophyIcon,
} from './battle-parts';
import type { Lobby } from './BattleLobby';
import { type Spot, useScrub } from './use-scrub';

type Side = 0 | 1;
const SIDES = [0, 1] as const;

/** A place on the timeline. */
const share = (turns: number, of: BattleStory) => `${(turns / of.turns) * 100}%`;
/** The same for what is dragged: then it is where the finger is, between two ticks too. */
const whereabouts = (turns: number, of: BattleStory) => `var(--dragged, ${share(turns, of)})`;

/** What a moment was, in a line, behind the one whose it was. */
const Told = ({
	entry,
	side,
	slot,
	formId,
	fate,
	teams,
	moveName,
	turned,
}: Moment & {
	teams: Lineups;
	moveName: (id: string) => string;
	turned: StageText['turned'];
}) => {
	const { t } = useTranslation('battle');
	const { name, pokemon } = teams[side][slot];
	const who = (
		<span className='r-bt-log-who' role='img' aria-label={name}>
			{fate === 'fainted' ? (
				<Fallen pokemon={pokemon} formId={formId} />
			) : (
				<FormImg pokemon={pokemon} formId={formId} />
			)}
		</span>
	);
	if (fate) {
		return (
			<>
				{who}
				{fate !== 'fainted' && <FormIcon />}
				<b>{fate === 'fainted' ? t('battle:report.fainted', { name }) : turned(fate, name, formId)}</b>
			</>
		);
	}
	if (entry.category === 'switch') {
		return (
			<>
				{who}
				{/* only where somebody chose to switch */}
				{!entry.fainted && <SwitchIcon />}
				<b>{t('battle:team.comesIn', { name })}</b>
			</>
		);
	}
	return (
		<>
			{who}
			<MoveTypeIcon type={entry.type} />
			<b>{moveName(entry.moveId)}</b>
			<span className='r-bt-log-hit'>
				{entry.shielded ? (
					<>
						<ShieldIcon /> {t('battle:shielded')}
					</>
				) : (
					`−${entry.damage}`
				)}
			</span>
		</>
	);
};
/** Everyone of a side as the battle left them. */
const Squad = ({
	side,
	title,
	team,
	story,
}: {
	side: Side;
	title: string;
	team: ReadonlyArray<Fighter>;
	story: BattleStory;
}) => {
	const { t } = useTranslation(['battle', 'pokemonDetail']);
	return (
		<ul className='r-bt-squad' data-side={side} aria-label={title}>
			{team.map(({ name, pokemon }, slot) => {
				const { hp, maxHp, damage } = story.deeds[side][slot];
				return (
					<li key={slot} data-out={hp <= 0 ? '' : undefined}>
						<span className='r-bt-squad-art'>
							<SpriteImg pokemon={pokemon} loading='lazy' />
							{pokemon.isShadow && <ShadowMark />}
						</span>
						<b>{name}</b>
						<i aria-hidden='true'>
							<i style={{ width: `${(hp / maxHp) * 100}%` }} />
						</i>
						<span>
							{hp}/{maxHp} {t('pokemonDetail:hero.stats.hp')}
						</span>
						<span>
							{t('battle:moves.damage')} {damage}
						</span>
						{story.best?.side === side && story.best.slot === slot && <em>{t('battle:report.best')}</em>}
					</li>
				);
			})}
		</ul>
	);
};

/** One Pokémon's HP for as long as it was on the field: it falls in steps, as it was hit. */
const pathOf = ({ from, to, steps }: Stint) => {
	const line = steps.map(([at, left], i) => `${i === 0 ? 'M0 ' : `H${at - from}V`}${100 - left * 100}`).join('');
	return { line: `${line}H${to - from}`, area: `${line}H${to - from}V100H0Z` };
};

/** How wide the pictures along the timeline are with their frame, on a narrow one too, and the icon in front of a new form. */
const PICTURE = { wide: 36, narrow: 26 };
const ICON = 17;
/** How much wider one is with two Pokémon in it. */
const SECOND = 1.05;
const NARROW = 560;
/** Between two of them. */
const GAP = 3;
/** How much smaller they get at most. */
const SMALLEST = 0.7;

/** Who came in and how, where they fell, and who won: in pictures, each where it happened or as near to it as there is room. */
const Marks = ({
	marks,
	team,
	turns,
	width,
	looked,
	large,
}: {
	marks: ReadonlyArray<Mark>;
	team: ReadonlyArray<Fighter>;
	turns: number;
	width: number;
	looked: number | undefined;
	large: boolean;
}) => {
	const size = width > NARROW ? 'wide' : 'narrow';
	/** One that changes does so often, and its picture says it too: on a narrow one that has to do. */
	const hasIcon = ({ kind }: Mark) => kind === 'form' && size === 'wide';
	// what happens at once is on the same spot, one on top of the other
	const stacks = atOnce(marks);
	const beside = stacks.map((stack) =>
		stack.some(({ from }) => from) ? SECOND * PICTURE[size] : stack.some(hasIcon) ? ICON : 0
	);
	const natural = beside.reduce((sum, icon) => sum + PICTURE[size] + icon, 0);
	/** Where there are many, they are smaller, rather than on top of each other. */
	const fit = Math.max(SMALLEST, Math.min(1, width / natural));
	const [picture, icon] = [PICTURE[size] * fit, ICON * fit];
	const wide = beside.map((icon) => icon * fit + picture);
	// the middle of each is on its moment, also at both ends of the line: half a picture is beyond them
	const places = placeInRow(
		stacks.map(([{ at }], i) => ({ start: (at / turns) * width + (picture - wide[i]) / 2, width: wide[i] + GAP })),
		width + picture + GAP
	).map((x) => x - picture / 2);
	return (
		<div className='r-bt-marks' style={{ ['--pic' as string]: `${picture}px`, ['--icon' as string]: `${icon}px` }}>
			{stacks.map((stack, i) => {
				const [{ at }] = stack;
				return (
					<div
						key={at}
						className='r-bt-stack'
						data-at={at}
						data-open={at === looked ? (large ? 'large' : '') : undefined}
						style={{
							left: places[i],
							width: wide[i],
							['--more' as string]: stack.length - 1,
							// where its moment is
							['--stem' as string]: `${Math.max(5, Math.min(wide[i] - 5, (at / turns) * width - places[i]))}px`,
						}}
					>
						{stack.map((mark, k) => {
							const { kind, slot, formId, from } = mark;
							return (
								// the last of them is the one next to the line, in front of the others
								<span key={k} data-kind={kind} style={{ ['--up' as string]: stack.length - 1 - k }}>
									{hasIcon(mark) && <FormIcon />}
									{from ? (
										<span className='r-bt-swap'>
											<FormImg pokemon={team[from.slot].pokemon} formId={from.formId} />
											<FormImg pokemon={team[slot].pokemon} formId={formId} />
											<SwitchIcon />
										</span>
									) : kind === 'won' ? (
										<TrophyIcon />
									) : kind === 'fainted' ? (
										<Fallen pokemon={team[slot].pokemon} formId={formId} />
									) : (
										<FormImg pokemon={team[slot].pokemon} formId={formId} />
									)}
								</span>
							);
						})}
					</div>
				);
			})}
		</div>
	);
};
/** How wide a Charged Move is on it. */
const THROW = { wide: 24, narrow: 6 };

/** What both sides went through, over and under the time: their Pokémon, the HP these had, and the Charged Moves they threw. */
const Course = memo(function Course({
	story,
	marks,
	teams,
	looked,
	large,
}: {
	story: BattleStory;
	marks: ReturnType<typeof marksOf>;
	teams: Lineups;
	/** The moment that is looked at. */
	looked: number | undefined;
	/** Whether its pictures are larger, for having been tapped. */
	large: boolean;
}) {
	const throws = useMemo(() => {
		const all = momentsOf(story).filter(({ entry, fate }) => !fate && entry.category === 'charged');
		return SIDES.map((side) => all.filter(({ entry }) => entry.actor === side));
	}, [story]);
	const ref = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => setWidth(el.clientWidth);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const half = (side: Side) => {
		const each = THROW[width > NARROW ? 'wide' : 'narrow'];
		const places = placeInRow(
			throws[side].map(({ at }) => ({ start: (at / story.turns) * width, width: each })),
			width + each
		);
		return (
			<div className='r-bt-half' data-side={side}>
				{width > 0 && (
					<Marks
						marks={marks[side]}
						team={teams[side]}
						turns={story.turns}
						width={width}
						looked={looked}
						large={large}
					/>
				)}
				<div className='r-bt-stints'>
					{story.stints[side].map((stint) => {
						const { from, to } = stint;
						const { line, area } = pathOf(stint);
						return (
							<div key={from} style={{ left: share(from, story), width: share(to - from, story) }}>
								<svg viewBox={`0 0 ${to - from} 100`} preserveAspectRatio='none'>
									<path d={area} />
									<path d={line} />
								</svg>
							</div>
						);
					})}
				</div>
				<div className='r-bt-throws'>
					{throws[side].map(
						({ entry }, i) =>
							entry.category === 'charged' && (
								<span key={i} style={{ left: places[i] }} data-shielded={entry.shielded ? '' : undefined}>
									<MoveTypeIcon type={entry.type} />
									{entry.shielded && <ShieldIcon />}
								</span>
							)
					)}
				</div>
			</div>
		);
	};
	return (
		<div ref={ref} className='r-bt-course' aria-hidden='true'>
			{half(0)}
			<div className='r-bt-axis'>
				{ticksOf(story.turns).map((turns) => (
					<span key={turns} style={{ left: share(turns, story) }}>
						{turnClock(turns).replace(/\.\d$/, '')}
					</span>
				))}
			</div>
			{half(1)}
		</div>
	);
});

/** How near the pointer has to be to a Charged Move or a switch to mean it, in pixels. */
const NEAR = 9;
/** How far beside a picture a finger may be and still mean it. */
const FINGER = 6;

/**
 * How a battle went, in full and always there: who won and what is left of everyone, the course of it to go through with the pointer,
 * a finger or the arrow keys, and its Charged Moves and switches one by one. Going through it plays nothing: that is what the
 * buttons are for.
 */
export const BattleReport = ({
	log,
	winner,
	result,
	titles,
	teams: fighters,
	moveName,
	turned,
	at,
	pinned,
	onLook,
	onWatch,
	onPlay,
	own,
	children,
}: {
	log: BattleLog;
	winner: Winner;
	/** Who won, in words. */
	result: string;
	/** What the two sides are called. */
	titles: readonly [string, string];
	teams: Lineups;
	moveName: (moveId: string) => string;
	/** What there is to say when a Pokémon changes its form. */
	turned: StageText['turned'];
	/** The moment looked at, in turns; without one, how it ended. */
	at: number | undefined;
	/** The one the player marked: it stays marked, whatever else is looked at, until it is asked for again. */
	pinned: number | undefined;
	/** Marks a moment, or none. */
	onLook: (turns: number | undefined) => void;
	/** Shows the battle on the phone, from the beginning or from that turn on. */
	onWatch: (from?: number) => void;
	/** Lets the player fight it. */
	onPlay: () => void;
	/** The battle the player fought is there too: whether it is the one told here. */
	own?: { shown: boolean; onShow: (own: boolean) => void } | undefined;
	/** What else there is to know. */
	children?: ReactNode;
}) => {
	const { t, i18n } = useTranslation(['battle', 'pokemonDetail', 'moveDetail', 'teams']);
	/** Under the names they have on the phone. */
	const teams = useMemo((): Lineups => {
		const named = (side: Side) => fighters[side].map((fighter) => ({ ...fighter, name: plainName(fighter) }));
		return [named(0), named(1)];
	}, [fighters]);
	const story = useMemo(() => tellBattle(log, winner), [log, winner]);
	const moments = useMemo(() => momentsOf(story), [story]);
	const marks = useMemo(() => marksOf(story, winner), [story, winner]);
	const scores = useMemo(() => ratingsOf(log), [log]);
	/** The moment under the mouse, on the timeline and in the list. */
	const [hover, setHover] = useState<number>();
	const [over, setOver] = useState<number>();
	/** The pictures a finger has opened, and the mark there was then: they are open until that changes, and leave it where it is. */
	const [open, setOpen] = useState<{ at: number; by: number | undefined }>();
	const opened = open && open.by === pinned ? open.at : undefined;
	const plotRef = useRef<HTMLDivElement>(null);
	const toldRef = useRef<HTMLParagraphElement>(null);
	/** The turn it was last dragged to. */
	const dragged = useRef<number>(undefined);
	/** The one asked for, and only then is there something to tell; what is left of everyone is always there, from the end. */
	const looked = hover ?? opened ?? at;
	const now = hover ?? at ?? story.turns;
	const { sides } = frameAt(story, now);

	const team = teams[0].length > 1;
	const left = SIDES.map((side) => story.deeds[side].filter(({ hp }) => hp > 0).length);
	const summary = team
		? t('battle:team.left', { n: `${left[0]}–${left[1]}` })
		: winner === null
			? ''
			: t('battle:hpLeft', { hp: story.deeds[winner][0].hp, max: story.deeds[winner][0].maxHp });
	const margin =
		story.margin &&
		// no need to rub it in
		!(own?.shown && winner === 1) &&
		{
			close: t('battle:report.close'),
			solid: t('battle:report.solid'),
			clear: t('battle:report.clear'),
		}[story.margin];
	const percent = (n: number) => new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(n);

	/** The moment meant by a place on the timeline: that of a Charged Move or switch that is there, if there is one. */
	const near = (turns: number, reach: number) => {
		const [closest] = moments
			.filter((m) => Math.abs(m.at - turns) <= reach)
			.sort((a, b) => Math.abs(a.at - turns) - Math.abs(b.at - turns));
		return closest?.at ?? Math.round(turns);
	};
	/** What is at a place: the pictures there, which may stand a little beside their moment or on top of each other, or that moment. */
	const aim = ({ along, x, y, touch }: Spot) => {
		const plot = plotRef.current!;
		const room = touch ? FINGER : 0;
		const [found] = [...plot.querySelectorAll<HTMLElement>('[data-at]')]
			.map((el) => {
				const { left, right, top, bottom } = el.getBoundingClientRect();
				return { el, away: Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom)) };
			})
			.filter(({ away }) => away <= room)
			// the ones that are open lie over the others
			.sort((a, b) => a.away - b.away || Number('open' in b.el.dataset) - Number('open' in a.el.dataset));
		if (found) return { turns: Number(found.el.dataset.at), picture: found.el.classList.contains('r-bt-stack') };
		const turns = along * story.turns;
		const reach = (NEAR / plot.clientWidth) * story.turns;
		// a finger can't hit the very tick that is marked to take the mark away
		const again = touch && pinned !== undefined && Math.abs(pinned - turns) <= reach;
		return { turns: again ? pinned : near(turns, reach), picture: false };
	};
	const scrub = useScrub({
		onTap: (spot) => {
			const { turns, picture } = aim(spot);
			// a finger can't hover: it opens the pictures instead of going there
			if (spot.touch && picture) return setOpen(turns === opened ? undefined : { at: turns, by: pinned });
			setHover(undefined);
			setOpen(undefined);
			mark(turns);
		},
		onDrag: (along) => {
			const turns = Math.round(along * story.turns);
			// the line stays with the finger, whatever it takes to draw the rest
			plotRef.current!.style.setProperty('--dragged', `${along * 100}%`);
			if (turns === dragged.current) return;
			dragged.current = turns;
			// what is told on the way may take several lines: the list under it does not jump up and down with them
			const told = toldRef.current!;
			told.style.minHeight = `${told.offsetHeight}px`;
			setOpen(undefined);
			onLook(turns);
		},
		onDrop: () => {
			plotRef.current!.style.removeProperty('--dragged');
			toldRef.current!.style.removeProperty('min-height');
			dragged.current = undefined;
		},
		onHover: (spot) => setHover(spot && aim(spot).turns),
	});
	const mark = (turns: number) => onLook(turns === pinned ? undefined : turns);
	const stateOf = (side: Side) => {
		const { slot, hp } = sides[side];
		return `${teams[side][slot].name} ${hp}/${story.deeds[side][slot].maxHp} ${t('pokemonDetail:hero.stats.hp')}`;
	};

	return (
		<section className='r-tm-panel r-bt-report'>
			{own && (
				<div className='r-seg' role='group' aria-label={t('battle:mode.label')}>
					{[false, true].map((mine) => (
						<button
							key={String(mine)}
							type='button'
							data-active={own.shown === mine}
							aria-pressed={own.shown === mine}
							onClick={() => own.onShow(mine)}
						>
							{mine ? t('battle:duel.yours') : t('battle:duel.simulated')}
						</button>
					))}
				</div>
			)}

			<div className='r-bt-board'>
				<div className='r-bt-verdict'>
					{!own && <p>{t('battle:duel.simulated')}</p>}
					<h2 role='status' data-side={winner ?? undefined}>
						{result}
					</h2>
					<p className='r-bt-scores' title={t('battle:ratingHint')}>
						<Score rating={scores[0]} />
						{t('teams:score.heading')}
						<Score rating={scores[1]} />
					</p>
					<p>{[margin, summary, turnClock(story.turns)].filter(Boolean).join(' · ')}</p>
					<div className='r-tm-actions'>
						<button type='button' className='r-tm-btn' onClick={() => onWatch()}>
							<PlayIcon playing={false} />
							{own?.shown ? t('battle:report.replay') : t('battle:duel.watch')}
						</button>
						<button type='button' className='r-tm-btn r-tm-btn--ghost' onClick={onPlay}>
							{own?.shown ? t('battle:duel.again') : t('battle:duel.play')}
						</button>
					</div>
					{!own && <p className='r-bt-hint'>{t('battle:report.hint')}</p>}
				</div>
				{SIDES.map((side) => (
					<Squad key={side} side={side} title={titles[side]} team={teams[side]} story={story} />
				))}
			</div>

			<div className='r-bt-now'>
				{SIDES.map((side) => {
					const { slot, formId, hp, energy, shields } = sides[side];
					const { name, pokemon } = teams[side][slot];
					return (
						<div key={side} data-side={side}>
							<span className='r-bt-log-who'>
								{hp > 0 ? <FormImg pokemon={pokemon} formId={formId} /> : <Fallen pokemon={pokemon} formId={formId} />}
							</span>
							<p>
								<b>{name}</b>
								<span>
									<b>
										{hp}/{story.deeds[side][slot].maxHp}
									</b>{' '}
									{t('pokemonDetail:hero.stats.hp')}
								</span>
								<span>
									<b>{energy}</b> {t('moveDetail:statLabels.nrg')}
								</span>
								<span role='img' aria-label={`${t('battle:scenarios.heading')}: ${shields}`}>
									{[1, 2].map((n) => (
										<ShieldIcon key={n} used={n > shields} />
									))}
								</span>
							</p>
						</div>
					);
				})}
				<div>
					<b className='r-bt-clock'>{turnClock(now)}</b>
					<button
						type='button'
						className='r-tm-btn r-tm-btn--ghost'
						// from the marked moment; nothing is left to see at the end
						disabled={pinned === undefined || pinned >= story.turns}
						onClick={() => onWatch(pinned)}
					>
						{t('battle:report.fromHere')}
					</button>
				</div>
			</div>

			<div className='r-bt-chart' data-stacked={marks.some((of) => atOnce(of).length < of.length) ? '' : undefined}>
				<div className='r-bt-scale' aria-hidden='true'>
					<span>{t('pokemonDetail:hero.stats.hp')}</span>
					{SIDES.map((side) => (
						<span key={side} data-side={side}>
							<i>{percent(1)}</i>
							<i>{percent(0.5)}</i>
						</span>
					))}
				</div>
				<div ref={plotRef} className='r-bt-plot' {...scrub}>
					<Course story={story} marks={marks} teams={teams} looked={looked} large={looked === opened} />
					<span className='r-bt-cursor' style={{ left: whereabouts(now, story) }} aria-hidden='true'>
						{SIDES.map((side) => (
							<i
								key={side}
								data-side={side}
								style={{ ['--left' as string]: sides[side].hp / story.deeds[side][sides[side].slot].maxHp }}
							/>
						))}
					</span>
					{pinned !== undefined && (
						<span className='r-bt-pin' style={{ left: whereabouts(pinned, story) }} aria-hidden='true'>
							<b data-at={pinned} style={{ ['--along' as string]: whereabouts(pinned, story) }}>
								{turnClock(pinned)}
							</b>
						</span>
					)}
					<input
						type='range'
						min={0}
						max={story.turns}
						step={1}
						value={pinned ?? at ?? story.turns}
						aria-label={t('battle:position')}
						aria-valuetext={`${turnClock(now)}. ${stateOf(0)}, ${stateOf(1)}`}
						onChange={(e) => {
							setHover(undefined);
							onLook(Number(e.target.value));
						}}
						onKeyDown={(e) => {
							if (e.key === 'Escape') onLook(undefined);
						}}
					/>
				</div>
				<p ref={toldRef} className='r-bt-event'>
					{moments
						.filter((m) => m.at === looked)
						.map((moment, i) => (
							<span key={i} data-side={moment.side}>
								<Told {...moment} teams={teams} moveName={moveName} turned={turned} />
							</span>
						))}
				</p>
			</div>

			<div>
				<h3 className='r-bt-h'>{t('battle:report.moments')}</h3>
				{moments.length === 0 ? (
					<p className='r-bt-hint'>{t('battle:noCharged')}</p>
				) : (
					<ol className='r-bt-log' onPointerLeave={() => setOver(undefined)}>
						{moments.map((moment, i) => {
							const { at: turns, side } = moment;
							return (
								<li key={i}>
									<button
										type='button'
										data-side={side}
										aria-current={turns === pinned ? 'step' : undefined}
										aria-pressed={turns === pinned}
										// what happened at once belongs together
										data-over={turns === over || turns === looked ? '' : undefined}
										onPointerEnter={(e) => setOver(e.pointerType === 'mouse' ? turns : undefined)}
										onClick={() => mark(turns)}
									>
										<span className='r-bt-log-time'>{turnClock(turns)}</span>

										<Told {...moment} teams={teams} moveName={moveName} turned={turned} />
									</button>
								</li>
							);
						})}
					</ol>
				)}
			</div>
			{children}
		</section>
	);
};

/** In the place of the report, for as long as the player wants to be surprised by who they are up against. */
export const HiddenReport = ({
	sides,
	onReveal,
	onPlay,
}: {
	sides: Lobby['sides'];
	onReveal: () => void;
	onPlay: () => void;
}) => {
	const { t } = useTranslation('battle');
	return (
		<section className='r-tm-panel r-bt-report'>
			<div className='r-bt-board' data-secret=''>
				<div className='r-bt-verdict'>
					<p>{t('battle:duel.simulated')}</p>
					<h2>{t('battle:report.hidden')}</h2>
					<p className='r-bt-hint'>{t('battle:report.hiddenHint')}</p>
					<div className='r-tm-actions'>
						<button type='button' className='r-tm-btn' onClick={onPlay}>
							{t('battle:duel.play')}
						</button>
						<button type='button' className='r-tm-btn r-tm-btn--ghost' onClick={onReveal}>
							{t('battle:report.show')}
						</button>
					</div>
				</div>
				{SIDES.map((side) => (
					// the phone and the cards say who they are: here they only show what is known, and what isn't
					<ul key={side} className='r-bt-squad' data-side={side} aria-hidden='true'>
						{sides[side].fighters.map((fighter, slot) => (
							<li key={slot}>
								<span className='r-bt-squad-art'>
									{fighter ? <SpriteImg pokemon={fighter.pokemon} loading='lazy' /> : <span>?</span>}
									{fighter?.pokemon.isShadow && <ShadowMark />}
								</span>
								{fighter && <b>{plainName(fighter)}</b>}
							</li>
						))}
					</ul>
				))}
			</div>
		</section>
	);
};
