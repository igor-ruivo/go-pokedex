import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { ShadowMark } from '../../components/ShadowMark';
import { goSpriteUrl, SpriteImg } from '../../components/Sprite';
import type { IGamemasterPokemon } from '../../DTOs/IGamemasterPokemon';
import { type BattleOutcome, ratingsOf, SHIELD_COUNTS, type Shields, type Winner } from '../../lib/battle-sim';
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

/** How the simulation ends, in a line: who wins, between the scores of the two sides. */
export const Outcome = ({ log, winner, result }: { log: BattleLog; winner: Winner; result: string }) => {
	const { t } = useTranslation(['battle', 'teams']);
	const scores = useMemo(() => ratingsOf(log), [log]);
	return (
		<div className='r-bt-outcome' title={`${t('teams:score.heading')}: ${t('battle:ratingHint')}`}>
			<Score rating={scores[0]} />
			<p>
				<small>{t('battle:duel.simulated')}</small>
				<b data-side={winner ?? undefined}>{result}</b>
			</p>
			<Score rating={scores[1]} />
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
	team,
	children,
	aside,
}: {
	to: { pathname: string; search: string };
	team: ReadonlyArray<Pick<Fighter, 'name' | 'pokemon'>>;
	children?: ReactNode;
	/** What there is to say at the end of the line. */
	aside?: ReactNode;
}) => (
	<Link className='r-bt-team' to={to}>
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
	return (
		<button type='button' className='r-tm-btn r-tm-btn--ghost' onClick={() => void copy()}>
			{copied ? t('teams:builder.copied') : t('teams:builder.copyLink')}
		</button>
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
	outcomes: ReadonlyArray<ReadonlyArray<BattleOutcome>>;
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
					{outcomes.map((of, row) => (
						<tr key={row}>
							<th scope='row' data-side={0}>
								{heads[0][row]}
							</th>
							{of.map(({ winner, hp, maxHp }, column) => {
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
