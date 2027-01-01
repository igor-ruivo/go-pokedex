import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ShadowMark } from '../../components/ShadowMark';
import { SpriteImg } from '../../components/Sprite';
import type { TeamLeague } from '../../DTOs/ITeamBuilder';
import { LEAGUE_CP } from '../../lib/league-caps';
import { homeLeagueIcon } from '../home/LeaguePlate';
import { type Fighter, PlayIcon, ShieldIcon } from './battle-parts';

interface LobbySide {
	title: string;
	/** What else there is to say about them. */
	note?: string | undefined;
	/** Its Pokémon, the one that starts first; nothing for one of theirs still to be picked, or an opponent they only get to see in the battle. */
	fighters: ReadonlyArray<Fighter | undefined>;
	shields: number;
	/** A button that goes with them, at the end of their title. */
	action?: ReactNode;
	onPick: (slot: number) => void;
}
/** Who is about to fight, and under what rules. */
export interface Lobby {
	league: TeamLeague;
	leagueLabel: string;
	/** The player's side, and the other one. */
	sides: readonly [LobbySide, LobbySide];
}

const NO_CAP = 10000;

/** What the phone shows before a battle: the league, both sides, and the way in. A tap on a Pokémon changes it for another. */
export const BattleLobby = ({
	league,
	leagueLabel,
	sides,
	problems = [],
	onFight,
	onWatch,
	onNext,
	pending = false,
}: Lobby & {
	/** What keeps them from battling. */
	problems?: ReadonlyArray<string>;
	onFight?: () => void;
	/** Not for an opponent the player doesn't know yet. */
	onWatch?: (() => void) | undefined;
	/** Finds another opponent at random, and fights it. */
	onNext?: (() => void) | undefined;
	/** There will be a simulation to watch in a moment. */
	pending?: boolean;
}) => {
	const { t } = useTranslation(['battle', 'teams']);
	const icon = homeLeagueIcon(league);
	const simulated = pending || !!onWatch;

	const half = (side: 0 | 1) => {
		const { title, note, fighters, shields, action, onPick } = sides[side];
		return (
			<div className='r-bt-lobby-team' data-size={fighters.length}>
				<p>
					<b>{title}</b>
					<span>
						{[1, 2].map((n) => (
							<ShieldIcon key={n} used={n > shields} />
						))}
					</span>
					{action}
				</p>
				<ul>
					{fighters.map((fighter, slot) => (
						<li key={slot}>
							<button
								type='button'
								aria-label={
									fighter
										? t('teams:builder.change', { name: fighter.name })
										: t('teams:builder.slotN', { n: slot + 1 })
								}
								onClick={() => onPick(slot)}
							>
								{fighter ? (
									<>
										<span className='r-bt-lobby-art'>
											<SpriteImg pokemon={fighter.pokemon} />
											{fighter.pokemon.isShadow && <ShadowMark />}
										</span>
										<b>{fighter.name}</b>
										<small>
											{t('teams:builder.cp')} {fighter.cp}
										</small>
									</>
								) : (
									<span className='r-bt-lobby-art' data-unknown=''>
										{side === 1 ? (
											'?'
										) : (
											<svg viewBox='0 0 24 24' aria-hidden='true'>
												<path d='M12 5v14M5 12h14' />
											</svg>
										)}
									</span>
								)}
							</button>
						</li>
					))}
				</ul>
				{note && <p className='r-bt-lobby-note'>{note}</p>}
			</div>
		);
	};

	return (
		<div className='r-bt-lobby'>
			<div className='r-bt-lobby-half' data-side={1}>
				<p className='r-bt-lobby-league'>
					{icon && <img src={icon} alt='' width={26} height={26} />}
					<b>{leagueLabel}</b>
					{LEAGUE_CP[league] < NO_CAP && (
						<span>
							{t('teams:builder.cp')} {LEAGUE_CP[league]}
						</span>
					)}
				</p>
				{half(1)}
			</div>
			<div className='r-bt-lobby-split'>
				<svg viewBox='0 0 100 64' preserveAspectRatio='none' aria-hidden='true'>
					<path d='M0 49 100 13V64H0Z' />
					<path data-side={1} d='M0 45 100 9V13L0 49Z' />
					<path data-side={0} d='M0 49 100 13V17L0 53Z' />
				</svg>
				{onFight || simulated ? (
					<div className='r-bt-lobby-ways'>
						{onFight && (
							<button type='button' className='r-tm-btn' onClick={onFight}>
								{t(simulated ? 'battle:duel.play' : 'battle:duel.fight')}
							</button>
						)}
						{simulated && (
							<button
								type='button'
								className={onFight ? 'r-tm-btn r-tm-btn--ghost' : 'r-tm-btn'}
								aria-label={t('battle:duel.watch')}
								disabled={pending}
								onClick={onWatch}
							>
								<PlayIcon playing={false} />
								{t('battle:duel.simulated')}
							</button>
						)}
					</div>
				) : (
					<span aria-hidden='true'>VS</span>
				)}
			</div>
			<div className='r-bt-lobby-half' data-side={0}>
				{half(0)}
				<div className='r-bt-lobby-more' role='status'>
					{problems.map((problem) => (
						<p key={problem}>{problem}</p>
					))}
				</div>
				{onNext && (
					<button type='button' className='r-bt-lobby-next' onClick={onNext}>
						{t('battle:team.newRival')}
					</button>
				)}
			</div>
		</div>
	);
};
