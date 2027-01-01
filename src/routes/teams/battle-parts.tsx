import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { ShadowMark } from '../../components/ShadowMark';
import { goSpriteUrl, SpriteImg } from '../../components/Sprite';
import type { IGamemasterPokemon } from '../../DTOs/IGamemasterPokemon';
import { type BattleStory, tellBattle } from '../../lib/battle-report';
import {
	type BattleOutcome,
	type Comparison,
	ratingsOf,
	SHIELD_COUNTS,
	type Shields,
	turnClock,
	type Winner,
} from '../../lib/battle-sim';
import { artOf, boxOf, formsOf } from '../../lib/battle-stage/forms';
import type { StageMove } from '../../lib/battle-stage/stage';
import { R } from '../../lib/nav';
import type { BattleLog } from '../../lib/pvp-sim/battle';

/** The pieces the battles of one and of three share. */

export interface Fighter {
	name: string;
	pokemon: IGamemasterPokemon;
	cp: number;
	/** The name of its Fast Move, and its Charged Moves: the buttons of the stage. */
	fast: string;
	charged: ReadonlyArray<StageMove>;
}
/** Who fights on each side, the one that starts first. */
export type Lineups = readonly [ReadonlyArray<Fighter>, ReadonlyArray<Fighter>];

/** Its name without the form, for one that doesn't stay in the one it is picked in. */
export const plainName = ({ name, pokemon }: Fighter) =>
	formsOf(pokemon.speciesId).length > 1 ? pokemon.speciesName.replace(/\s*\(.*$/, '') : name;

/** A Pokémon in the form it has at that moment: for one that changes, that takes the game's own pictures, which there are of all of them. */
export const FormImg = ({ pokemon, formId }: { pokemon: Fighter['pokemon']; formId: string }) => {
	const [art, box] = formsOf(pokemon.speciesId).length > 1 ? [artOf(formId), boxOf(formId)] : [];
	return (
		<SpriteImg
			pokemon={pokemon}
			src={art && goSpriteUrl(art)}
			className={box && 'r-bt-cut'}
			// without the room around it, it is as big as the others
			style={
				box && {
					scale: 'none',
					transform: `scale(${0.96 / box[2]}) translate(${(0.5 - box[0]) * 100}%, ${(0.5 - box[1]) * 100}%)`,
				}
			}
			loading='lazy'
			ariaHidden
		/>
	);
};
/** The clearer a battle is, the stronger the colour of its score: this many points from an even one and it can't get any stronger. */
const CLEAR = 250;

/** The score of a side in a battle, as PvPoke gives it: greener the further above 500 it is, and redder the further below. */
export const Score = ({ rating }: { rating: number }) => (
	<b
		className='r-tm-rating r-bt-score'
		data-won={rating > 500 ? '' : undefined}
		style={{ ['--odds' as string]: Math.min(1, Math.abs(rating - 500) / CLEAR) }}
	>
		{rating}
	</b>
);

/** The app's loading mark: a battle is being simulated. */
const Simulating = () => {
	const { t } = useTranslation('teams');
	return <span className='r-spinner r-bt-simulating' role='status' aria-label={t('teams:threat.simulating')} />;
};
/** Stands where a battle will be told. */
export const BattleWait = () => (
	<div className='r-tm-panel r-bt-wait'>
		<Simulating />
	</div>
);

/** The battle the player fought, once there is one: whether it is the one that is told, instead of the simulated one. */
export interface OwnBattle {
	shown: boolean;
	onShow: (own: boolean) => void;
	/** How they did next to the AI, once that is known. */
	versus: Comparison | undefined;
}
/** The way from the simulated battle to the player's own, and back. */
export const WhoseBattle = ({ shown, onShow }: OwnBattle) => {
	const { t } = useTranslation('battle');
	return (
		<div className='r-seg r-bt-whose' role='group' aria-label={t('battle:mode.label')}>
			{[false, true].map((mine) => (
				<button
					key={String(mine)}
					type='button'
					data-active={shown === mine}
					aria-pressed={shown === mine}
					onClick={() => onShow(mine)}
				>
					{mine ? t('battle:duel.yours') : t('battle:duel.simulated')}
				</button>
			))}
		</div>
	);
};

/** What else there is to say of how a battle ended: how close it was, what is left of whom, and how long it took. */
export const OutcomeNote = ({
	story,
	winner,
	own,
}: {
	story: BattleStory;
	winner: Winner;
	own: OwnBattle | undefined;
}) => {
	const { t } = useTranslation('battle');
	const left = story.deeds.map((side) => side.filter(({ hp }) => hp > 0).length);
	const summary =
		story.deeds[0].length > 1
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
	return <p className='r-bt-note'>{[margin, summary, turnClock(story.turns)].filter((part) => part).join(' · ')}</p>;
};
/** Whether the player did better than the AI would have in their place, or worse. */
export const Versus = ({ shown, versus }: OwnBattle) => {
	const { t } = useTranslation('battle');
	if (!shown || !versus) return null;
	return (
		<p className='r-bt-versus' data-versus={versus}>
			{
				{
					wayBetter: t('battle:versus.wayBetter'),
					better: t('battle:versus.better'),
					same: t('battle:versus.same'),
					worse: t('battle:versus.worse'),
					wayWorse: t('battle:versus.wayWorse'),
				}[versus]
			}
		</p>
	);
};

/** How a battle ends, in short: who wins, between the scores of the two sides, and the little there is to add to that. */
export const Outcome = ({
	log,
	winner,
	result,
	own,
	pending = false,
}: {
	log: BattleLog;
	winner: Winner;
	result: string;
	own: OwnBattle | undefined;
	/** Nobody knows yet: the rest is only there to take as much room as it will. */
	pending?: boolean;
}) => {
	const { t } = useTranslation(['battle', 'teams']);
	const scores = useMemo(() => ratingsOf(log), [log]);
	const story = useMemo(() => tellBattle(log, winner), [log, winner]);
	return (
		<div
			className='r-bt-outcome'
			data-pending={pending ? '' : undefined}
			title={pending ? undefined : `${t('teams:score.heading')}: ${t('battle:ratingHint')}`}
		>
			{own && <WhoseBattle {...own} />}
			{pending && <Simulating />}
			<Score rating={scores[0]} />
			<p>
				{!own && <small>{t('battle:duel.simulated')}</small>}
				<b data-side={winner ?? undefined}>{result}</b>
			</p>
			<Score rating={scores[1]} />
			<OutcomeNote story={story} winner={winner} own={own} />
			{own && <Versus {...own} />}
		</div>
	);
};

/** It takes another form. */
export const FormIcon = () => (
	<svg className='r-bt-form-icon' viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M10 3.5c.9 5 2.6 6.8 7.5 7.7-4.9.9-6.6 2.7-7.5 7.7-.9-5-2.6-6.8-7.5-7.7 4.9-.9 6.6-2.7 7.5-7.7z' />
		<path d='M18.5 14.5c.45 2.5 1.3 3.4 3.7 3.85-2.4.45-3.25 1.35-3.7 3.85-.45-2.5-1.3-3.4-3.7-3.85 2.4-.45 3.25-1.35 3.7-3.85z' />
	</svg>
);

/** A Pokémon that fainted: without its colours, and crossed out. */
export const Fallen = (as: { pokemon: Fighter['pokemon']; formId: string }) => (
	<span className='r-bt-fallen'>
		<FormImg {...as} />
		<svg viewBox='0 0 24 24' aria-hidden='true'>
			<path d='m5 5 14 14M19 5 5 19' />
			<path d='m5 5 14 14M19 5 5 19' />
		</svg>
	</span>
);

/** The winner's cup. */
export const TrophyIcon = () => (
	<svg className='r-bt-trophy' viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M7.5 5.5H4.2c0 4 1.4 6.3 4.6 6.8M16.5 5.5h3.3c0 4-1.4 6.3-4.6 6.8' />
		<path d='M7 3h10v6.2c0 3.4-2 5.8-5 5.8s-5-2.4-5-5.8zM10.9 14.5h2.2V18h-2.2zM8.6 17.8h6.8l.9 3.2H7.7z' />
	</svg>
);
/** A Protect Shield: filled while it is there, an outline once it is used. */
export const ShieldIcon = ({ used = false }: { used?: boolean }) => (
	<svg className='r-bt-shield' data-used={used ? '' : undefined} viewBox='0 0 20 22' aria-hidden='true'>
		<path d='M10 1.5 18 5v6.2c0 4.6-3.4 7.7-8 9.3-4.6-1.6-8-4.7-8-9.3V5z' />
	</svg>
);

/** A move's type, as the picture the app draws it with. */
export const MoveTypeIcon = ({ type }: { type: string }) => (
	<img className='r-bt-type' src={`/images/types/${type.toLowerCase()}.png`} alt='' width={20} height={20} />
);

export const SwitchIcon = () => (
	<svg className='r-bt-switch-icon' viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M4.5 10.5A7.7 7.7 0 0 1 18.6 8M19.5 13.5A7.7 7.7 0 0 1 5.4 16M19 3.5V8h-4.5M5 20.5V16h4.5' />
	</svg>
);

export const PlayIcon = ({ playing }: { playing: boolean }) => (
	<svg viewBox='0 0 24 24' aria-hidden='true'>
		<path d={playing ? 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z' : 'M8 4.8v14.4L19.5 12z'} />
	</svg>
);

/** An eye that is crossed out. */
export const HideIcon = () => (
	<svg viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M4 4l16 16M9.6 5.5A9.4 9.4 0 0 1 12 5.2c4.8 0 8.2 3.9 9.4 6.8a12.6 12.6 0 0 1-2.7 3.8M6.4 7A12.4 12.4 0 0 0 2.6 12c1.2 2.9 4.6 6.8 9.4 6.8 1.7 0 3.2-.5 4.5-1.2M10.1 10.2a2.6 2.6 0 0 0 3.7 3.7' />
	</svg>
);

/** An open eye. */
export const ShowIcon = () => (
	<svg viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M2.6 12c1.2-2.9 4.6-6.8 9.4-6.8s8.2 3.9 9.4 6.8c-1.2 2.9-4.6 6.8-9.4 6.8S3.8 14.9 2.6 12Z' />
		<circle cx='12' cy='12' r='2.6' />
	</svg>
);

/** Two arrows that cross: anyone at random. */
export const ShuffleIcon = () => (
	<svg viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M17.5 3.5 21 7l-3.5 3.5M17.5 13.5 21 17l-3.5 3.5M3 17h1.9a5 5 0 0 0 4.1-2.2l4-5.6A5 5 0 0 1 17.1 7H21M3 7h1.9a5 5 0 0 1 4.1 2.2l.4.6M12.6 14.2l.4.6a5 5 0 0 0 4.1 2.2H21' />
	</svg>
);

/** Two arrows past each other: one side for the other. */
export const SwapIcon = () => (
	<svg viewBox='0 0 24 24' aria-hidden='true'>
		<path d='M16.5 4 20 7.5 16.5 11M20 7.5H5M7.5 13 4 16.5 7.5 20M4 16.5h15' />
	</svg>
);

/** What can be done with a side of the battle, as a picture: its name is there when it is pointed at. */
export const ActionButton = ({
	label,
	onClick,
	children,
}: {
	label: string;
	onClick: () => void;
	children: ReactNode;
}) => (
	<button
		type='button'
		className='r-tm-btn r-tm-btn--ghost r-bt-act'
		aria-label={label}
		title={label}
		onClick={onClick}
	>
		{children}
	</button>
);

/** The Pokémon of one side of the battle, in the team builder's own cards. */
export const BattleSide = ({
	side,
	title,
	action,
	children,
	after,
}: {
	side: 0 | 1;
	title: string;
	action: ReactNode;
	children: ReactNode;
	after?: ReactNode;
}) => (
	<section className='r-bt-side' data-side={side}>
		<header>
			<h2>{title}</h2>
			{action}
		</header>

		<div className='r-tm-stage r-bt-cards'>{children}</div>
		{after}
	</section>
);

/** A team in a line, as the way to somewhere: by its Pokémon's names, unless there is something else to say. */
export const TeamRow = ({
	to,
	state,
	team,
	children,
	aside,
}: {
	to: { pathname: string; search: string };
	/** What goes with the navigation. */
	state?: unknown;
	team: ReadonlyArray<Pick<Fighter, 'name' | 'pokemon'>>;
	children?: ReactNode;
	/** What there is to say at the end of the line. */
	aside?: ReactNode;
}) => (
	<Link className='r-bt-team' to={to} state={state}>
		<span>
			{team.map(({ name, pokemon }) => (
				<SpriteImg key={name} pokemon={pokemon} />
			))}
		</span>
		<b>
			{children ??
				team.map(({ name, pokemon }) => (
					<span key={name}>
						{name}
						{pokemon.isShadow && <ShadowMark className='r-tm-shadow-mark' />}
					</span>
				))}
		</b>
		{aside}
		<svg viewBox='0 0 24 24' aria-hidden='true'>
			<path d='m9 5 7 7-7 7' />
		</svg>
	</Link>
);

/** A whole team, to open in the team builder just as it is here: its moves, IVs and levels are in the link. */
export const TeamLink = ({
	league,
	team,
	fighters,
}: {
	league: string;
	team: string;
	fighters: ReadonlyArray<Fighter>;
}) => {
	const { t } = useTranslation('battle');
	return (
		<TeamRow to={{ pathname: R.teams, search: new URLSearchParams({ league, t: team }).toString() }} team={fighters}>
			{t('battle:team.open')}
		</TeamRow>
	);
};
/** Copies a link to the battle, which says who is in it even when the address doesn't. */
export const CopyLink = ({ search }: { search: () => URLSearchParams }) => {
	const { t } = useTranslation('teams');
	const [copied, setCopied] = useState(false);
	const copy = async () => {
		const url = new URL(window.location.href);
		url.search = search().toString();
		await navigator.clipboard?.writeText(url.href);
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1800);
	};
	const label = copied ? t('teams:builder.copied') : t('teams:builder.copyLink');
	return (
		<ActionButton label={label} onClick={() => void copy()}>
			<svg viewBox='0 0 24 24' aria-hidden='true'>
				<path
					d={
						copied
							? 'm5 12.5 4.5 4.5L19 7.5'
							: 'M10 14a4.2 4.2 0 0 0 6 0l3.2-3.2a4.2 4.2 0 0 0-6-6L12 6M14 10a4.2 4.2 0 0 0-6 0l-3.2 3.2a4.2 4.2 0 0 0 6 6L12 18'
					}
				/>
			</svg>
		</ActionButton>
	);
};

/** The head of a row or a column of the table below: a Pokémon, with its side's colour under it. */
export const GridHead = ({ fighter }: { fighter: Fighter }) => (
	<span className='r-bt-who'>
		<span role='img' aria-label={fighter.name}>
			<SpriteImg pokemon={fighter.pokemon} />
		</span>
		<b aria-hidden='true'>{fighter.name}</b>
	</span>
);

/** A number of shields, as the game shows them: those there are, and the empty places of the others. */
export const ShieldPips = ({ count }: { count: number }) => {
	const { t } = useTranslation('battle');
	return (
		<span className='r-bt-pips' role='img' aria-label={`${t('battle:scenarios.heading')}: ${count}`}>
			{SHIELD_COUNTS.slice(1).map((n) => (
				<ShieldIcon key={n} used={n > count} />
			))}
		</span>
	);
};
/** How many shields each team has for the battle. */
export const ShieldPicker = ({
	titles,
	shields,
	onPick,
}: {
	titles: readonly [string, string];
	shields: Shields;
	onPick: (shields: Shields) => void;
}) => {
	const { t } = useTranslation('battle');
	return (
		<div className='r-bt-shields'>
			{([0, 1] as const).map((side) => (
				<div key={side} data-side={side} role='group' aria-label={`${t('battle:scenarios.heading')}: ${titles[side]}`}>
					<b>{titles[side]}</b>
					<span className='r-seg'>
						{SHIELD_COUNTS.map((n) => (
							<button
								key={n}
								type='button'
								data-active={shields[side] === n}
								aria-pressed={shields[side] === n}
								onClick={() => onPick(side === 0 ? [n, shields[1]] : [shields[0], n])}
							>
								{n}
								<ShieldIcon used={n === 0} />
							</button>
						))}
					</span>
				</div>
			))}
		</div>
	);
};

/** Battles as a table: who wins each one, and how much of its HP is left. A tap picks one. */
export const OutcomeGrid = ({
	titles,
	heads,
	outcomes,
	fightersOf,
	labelOf,
	isPicked,
	onPick,
}: {
	/** What all of the rows (the first side) are about, and all of the columns. */
	titles?: readonly [ReactNode, ReactNode];
	/** Of the rows and of the columns. */
	heads: readonly [ReadonlyArray<ReactNode>, ReadonlyArray<ReactNode>];
	/** Not there yet while they are being fought. */
	outcomes: ReadonlyArray<ReadonlyArray<BattleOutcome>> | undefined;
	fightersOf: (row: number, column: number) => readonly [Fighter, Fighter];
	labelOf: (row: number, column: number) => string;
	isPicked?: (row: number, column: number) => boolean;
	onPick: (row: number, column: number) => void;
}) => {
	const { t } = useTranslation(['battle', 'pokemonDetail']);
	return (
		<div className='r-bt-grid'>
			<table>
				<thead>
					{titles && (
						<tr>
							<th scope='col' rowSpan={2}>
								{titles[0]}
							</th>
							<th scope='colgroup' colSpan={heads[1].length}>
								{titles[1]}
							</th>
						</tr>
					)}
					<tr>
						{!titles && <td />}
						{heads[1].map((head, column) => (
							<th key={column} scope='col' data-side={1}>
								{head}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{heads[0].map((head, row) => (
						<tr key={row}>
							<th scope='row' data-side={0}>
								{head}
							</th>
							{heads[1].map((_, column) => {
								const outcome = outcomes?.[row][column];
								if (!outcome)
									return (
										<td key={column}>
											<button type='button' disabled aria-label={labelOf(row, column)} />
										</td>
									);
								const { winner, hp, maxHp } = outcome;
								const fighters = fightersOf(row, column);
								const text =
									winner === null
										? t('battle:draw')
										: `${t('battle:wins', { name: fighters[winner].name })}, ${t('battle:hpLeft', { hp: hp[winner], max: maxHp[winner] })}`;
								return (
									<td key={column}>
										<button
											type='button'
											data-side={winner ?? undefined}
											aria-pressed={isPicked?.(row, column)}
											aria-label={`${labelOf(row, column)}: ${text}`}
											title={text}
											onClick={() => onPick(row, column)}
										>
											{winner === null ? (
												<span>{t('battle:draw')}</span>
											) : (
												<>
													<SpriteImg pokemon={fighters[winner].pokemon} />
													<span>
														<b>{hp[winner]}</b> {t('pokemonDetail:hero.stats.hp')}
														<small>{Math.max(1, Math.round((hp[winner] / maxHp[winner]) * 100))}%</small>
													</span>
													<i style={{ ['--left' as string]: hp[winner] / maxHp[winner] }} />
												</>
											)}
										</button>
									</td>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
};
