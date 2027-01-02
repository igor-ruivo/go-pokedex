import {
	type CSSProperties,
	memo,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import type { IGamemasterPokemon } from '../../DTOs/IGamemasterPokemon';
import { compareToAI, ratingsOf, turnClock, type Winner } from '../../lib/battle-sim';
import type { Ask, Duel } from '../../lib/battle-stage/duel';
import { firstForm, formsOf, preyOf, PREYS } from '../../lib/battle-stage/forms';
import { LAYOUT, matesOf, MIDDLE_KEY, movePlaces, nextBox } from '../../lib/battle-stage/hud';
import { drawStage, spriteSize } from '../../lib/battle-stage/scene';
import { buildScript, lengthOf, momentOf, type StageScript, TURN_MS, turnAt } from '../../lib/battle-stage/script';
import { STAGE_W } from '../../lib/battle-stage/stadium';
import type { Screen, Side, Sprite, Stage, StagePokemon, StageText, View } from '../../lib/battle-stage/stage';
import { cleanName } from '../../lib/format';
import type { BattleLog } from '../../lib/pvp-sim/battle';
import { getEffectiveness } from '../../lib/pvp-sim/damage';
import { ConfigKeys, readPersistentValue, writePersistentValue } from '../../utils/persistent-configs-handler';
import {
	inTurn,
	loadBack,
	loadPokemon,
	loadStageArt,
	loadTypeIcon,
	makeSprite,
	parksFor,
	typeIcon,
} from './battle-art';
import { BattleWait, type Fighter, type Lineups, Outcome, type OwnBattle, plainName, PlayIcon } from './battle-parts';
import { BattleLobby, type Lobby } from './BattleLobby';
import { BattleReport, HiddenReport } from './BattleReport';
import { PhoneFrame } from './PhoneFrame';
import { isSideways, useSideways } from './Upright';
import { useScrub } from './use-scrub';

/** Whether the player's Pokémon attacks by itself, or only while they tap or hold the field. */
const AutoSwitch = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) => {
	const { t } = useTranslation('battle');
	return (
		<button
			type='button'
			role='switch'
			aria-checked={on}
			className='r-bt-auto'
			// a click leaves the keyboard where it was: with the battle
			onMouseDown={(e) => e.preventDefault()}
			onClick={() => onChange(!on)}
		>
			<i aria-hidden='true' />
			{t('battle:duel.auto')}
		</button>
	);
};

/** The Pokémon of the battle on the page, as they are drawn; whoever stays for the next one doesn't have to be painted again. */
const sprites = new Map<string, Sprite>();
const VIEWS: ReadonlyArray<View> = ['back', 'front', 'close', 'card', 'thrown'];
/** The sizes they were last drawn at: a phone has two, that of the page and that of a battle that is played. */
let sizes: ReadonlyArray<ReadonlyArray<string>> = [];
const SIZES = 2;
/** A window that changes, as when a phone is turned, has sizes for a moment that it doesn't keep: nothing is painted for those. */
const SETTLED_MS = 200;
/** Gives a drawing's memory back at once. An iPhone has little for all of them together, and what is drawn beyond that stays blank. */
const letGo = ({ image, white }: Sprite) => {
	for (const drawing of [image, white]) if (drawing instanceof HTMLCanvasElement) drawing.width = 0;
};

/** Whether they have fought a battle since the app was opened: from then on there is always another opponent to go to. */
let everFought = false;

const calmPlease = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One side's battle in marks: a bar for each Charged Move (an outline when a shield takes it), a dot for each switch. */
const Lane = memo(function Lane({ show: { script, log }, side }: { show: Show; side: 0 | 1 }) {
	// where the timeline stands while it happens
	const at = (ms: number) => ({ left: `${(turnAt(script, log, ms) / lengthOf(log)) * 100}%` });
	return (
		<div className='r-bt-lane' data-side={side} aria-hidden='true'>
			{script.swaps
				.filter((s) => s.entry.actor === side)
				.map(({ start }) => (
					<b key={start} style={at(start)} />
				))}
			{script.hits
				.filter((h) => h.entry.actor === side && h.entry.category === 'charged')
				.map(({ entry, start }) => (
					<i key={start} style={at(start)} data-shielded={entry.shielded ? '' : undefined} />
				))}
		</div>
	);
});
const SPEEDS = [1, 2, 4] as const;
let lastSpeed: (typeof SPEEDS)[number] = 1;
/** A duel can be slowed down to learn the timing. */
const PACES = [1, 0.5] as const;
let lastPace: (typeof PACES)[number] = 1;

/** A battle to see from beginning to end. */
interface Show {
	log: BattleLog;
	script: StageScript;
	winner: Winner;
	/** Who won, in words. */
	result: string;
	/** Whether the player fought it. */
	played: boolean;
}

/** One the player fought, with what there is to learn from it. */
interface Played extends Show {
	idleTurns: number;
}

/** The canvas, and everything the painter needs at its present size. */
interface Painter {
	ctx: CanvasRenderingContext2D;
	scale: number;
	screen: Screen;
	stage: Stage;
}

/* ---------------------------------- playing ---------------------------------- */

/** A length of the stage (see LAYOUT) on the page. */
const u = (n: number) => `calc(${n} * var(--u))`;
/** Something that far from the left and that high up from the end of the stage: the buttons of the game all are. */
const low = (x: number, up: number, w: number, h: number): CSSProperties => ({
	left: u(x),
	bottom: u(up),
	width: u(w),
	height: u(h),
});

/** A button of the stage: the canvas draws it, this is where it is pressed. It answers to the touch, not to its end: another
 * finger may be holding the field. */
const Hit = ({
	label,
	style,
	round = false,
	disabled = false,
	hotkey,
	onPress,
}: {
	label: string;
	style: CSSProperties;
	round?: boolean;
	disabled?: boolean;
	hotkey?: number | undefined;
	/** With the finger it was pressed with; none from a keyboard or a screen reader. */
	onPress: (finger?: number) => void;
}) => (
	<button
		type='button'
		className='r-bt-hit'
		style={style}
		aria-label={label}
		aria-keyshortcuts={hotkey === undefined ? undefined : String(hotkey)}
		aria-disabled={disabled || undefined}
		data-round={round ? '' : undefined}
		onPointerDown={(e) => {
			e.stopPropagation();
			if (e.button === 0) onPress(e.pointerId);
		}}
		onClick={(e) => e.detail === 0 && onPress()}
		onContextMenu={(e) => e.preventDefault()}
	/>
);

/**
 * The player's hands on the stage, where the game has them: tapping the field attacks, the discs throw, the cards at the side
 * bring in a teammate, and a shield is offered when it can be used.
 */
const DuelPad = ({
	duel,
	ask,
	team,
	height,
	onPause,
}: {
	duel: Duel;
	ask: Ask | undefined;
	team: ReadonlyArray<Fighter>;
	/** Of the stage, in its own units. */
	height: number;
	onPause: () => void;
}) => {
	const { t } = useTranslation('battle');
	const padRef = useRef<HTMLButtonElement>(null);
	const { slot: active, reserves } = duel;
	const fighter = team[active];
	const { charged } = fighter;
	const places = movePlaces(charged);
	const placesRef = useRef(places);
	placesRef.current = places;
	// three are next to each other: none is over another
	const wide = charged.length > 2 ? LAYOUT.three.gap / 2 : 120;
	const wait = Math.ceil(duel.switchWait / 1000);
	const { start } = duel.log;
	const hps = duel.log.entries.at(-1)?.after[0].team ?? start[0].team;
	/** The fingers that attack for as long as they are down: one lifted does not stop another. */
	const fingers = useRef(new Set<number>());
	const attack = (finger?: number) => {
		duel.press();
		if (finger === undefined) duel.release();
		else fingers.current.add(finger);
	};
	const mateLabel = (slot: number) =>
		`${t('battle:duel.switch')}: ${team[slot].name}, ${hps[slot]}/${start[0].team[slot]}${wait > 0 ? ` (${wait})` : ''}`;

	useEffect(() => {
		padRef.current?.focus({ preventScroll: true });
		const held = fingers.current;
		const down = (e: KeyboardEvent) => {
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			const slot = Number(e.key) - 1;
			const move = placesRef.current.findIndex(({ key }) => key === slot + 1);
			if (e.key === 'Escape') onPause();
			else if (e.key === ' ' || e.key === 'Enter') {
				if (!(e.target instanceof HTMLElement && e.target.matches('.r-bt-hit, .r-bt-auto'))) duel.press();
				else return;
			} else if (slot === 0 || slot === 1) {
				// a key that was down already is no answer
				if (duel.ask?.kind === 'shield') {
					if (!e.repeat) duel.answerShield(slot === 0);
				} else if (duel.ask?.kind === 'replace') {
					if (!e.repeat) duel.switchTo(duel.reserves[slot]);
				} else if (!duel.throwMove(move)) duel.press();
			} else if (slot + 1 === MIDDLE_KEY && move >= 0) {
				if (!duel.throwMove(move)) duel.press();
			} else if (slot === 2 || slot === 3) duel.switchTo(duel.reserves[slot - 2]);
			else return;
			e.preventDefault();
		};
		const up = () => {
			if (held.size === 0) duel.release();
		};
		// wherever it is lifted, and whatever has become of what it pressed
		const lift = (e: PointerEvent) => {
			if (held.delete(e.pointerId)) up();
		};
		const away = () => {
			held.clear();
			up();
		};
		window.addEventListener('keydown', down);
		window.addEventListener('keyup', up);
		window.addEventListener('blur', away);
		window.addEventListener('pointerup', lift);
		window.addEventListener('pointercancel', lift);
		return () => {
			window.removeEventListener('keydown', down);
			window.removeEventListener('keyup', up);
			window.removeEventListener('blur', away);
			window.removeEventListener('pointerup', lift);
			window.removeEventListener('pointercancel', lift);
			away();
		};
	}, [duel, onPause]);

	const { run, card, shield, notNow } = LAYOUT;
	const replacing = ask?.kind === 'replace';
	return (
		<>
			<button
				ref={padRef}
				type='button'
				className='r-bt-pad'
				aria-label={fighter.fast}
				onPointerDown={(e) => {
					e.currentTarget.setPointerCapture(e.pointerId);
					attack(e.pointerId);
				}}
				onContextMenu={(e) => e.preventDefault()}
			/>
			<Hit
				round
				label={t('battle:pause')}
				style={{
					left: u(run.x - 25),
					top: `calc(var(--inset) + ${u(run.y - 25)})`,
					width: u(50),
					height: u(50),
				}}
				onPress={onPause}
			/>
			{duel.canThrow &&
				charged.map((m, i) => (
					<Hit
						key={i}
						label={m.name}
						hotkey={places[i].key}
						style={low(places[i].x - wide / 2, 8 + places[i].raised, wide, 126)}
						// until it is charged it is a part of the field like any other: a tap on it attacks
						onPress={(finger) => {
							if (!duel.throwMove(i)) attack(finger);
						}}
					/>
				))}
			{duel.canCall &&
				matesOf(team.length, active).map(
					(slot, i) =>
						reserves.includes(slot) && (
							<Hit
								key={slot}
								label={mateLabel(slot)}
								hotkey={3 + reserves.indexOf(slot)}
								disabled={wait > 0}
								// as far as the edge of the screen and halfway to the next one: nobody aims at a small card in a battle
								style={low(card.x - 9, card.up[i] - card.size - 11, STAGE_W - card.x + 9, card.size + 22)}
								onPress={() => duel.switchTo(slot)}
							/>
						)
				)}
			{replacing && duel.answerable && (
				<div role='alertdialog' aria-label={t('battle:stage.next')}>
					{reserves.map((slot, i) => {
						const box = nextBox(i, reserves.length, height);
						return (
							<Hit
								key={slot}
								label={mateLabel(slot)}
								hotkey={i + 1}
								style={low(box.x, height - box.y - box.h, box.w, box.h)}
								onPress={() => duel.switchTo(slot)}
							/>
						);
					})}
				</div>
			)}
			{ask?.kind === 'shield' && duel.answerable && (
				<div role='alertdialog' aria-label={t('battle:stage.useShield')}>
					<Hit
						label={t('battle:duel.block')}
						hotkey={1}
						style={low(shield.x - 72, shield.up - 60, 144, 124)}
						onPress={() => duel.answerShield(true)}
					/>
					<Hit
						label={t('battle:stage.notNow')}
						hotkey={2}
						style={low(LAYOUT.prompt.x, notNow.up - 34, LAYOUT.prompt.w, 62)}
						onPress={() => duel.answerShield(false)}
					/>
				</div>
			)}
		</>
	);
};
/** What there is to learn from a battle that was played: how the simulator does it, and what was left undone. */
const DuelReview = ({ played, simulated, teams }: { played: Played; simulated: Show; teams: Lineups }) => {
	const { t } = useTranslation('battle');
	/** What is left of whom: of both teams, the player's first, or of the one Pokémon that still stands. */
	const leftOf = ({ log, winner }: Show) => {
		const last = log.entries.at(-1)?.after ?? log.start;
		if (last[0].team.length > 1) {
			const [mine, theirs] = last.map(({ team }) => team.filter((hp) => hp > 0).length);
			return t('battle:team.left', { n: `${mine}–${theirs}` });
		}
		if (winner === null) return '';
		return `${teams[winner][0].name}: ${t('battle:hpLeft', { hp: last[winner].hp, max: log.start[winner].hp })}`;
	};
	return (
		<dl className='r-bt-facts'>
			<div>
				<dt>
					{t('battle:duel.simulated')}: {simulated.result}
				</dt>
				<dd>{leftOf(simulated)}</dd>
			</div>
			<div>
				<dt>
					{t('battle:duel.idle')}: {played.idleTurns}
				</dt>
			</div>
		</dl>
	);
};
/* ---------------------------------- the stage ---------------------------------- */

/**
 * The battle in its stadium, on a phone's screen: a canvas that draws whatever moment the clock is at (see lib/battle-stage). It
 * shows the simulated battle, or lets the player fight it themselves, which can then be watched again like any other.
 * The clock lives outside React — while it runs, only the canvas and the slider are touched — and nothing is drawn while the battle
 * is paused or off screen.
 */
export const BattleStage = ({
	battle,
	secret = false,
	hushed = false,
	pending = false,
	newDuel,
	onPlayed,
	onNext,
	teams,
	gamemaster,
	moveName,
	fightNow = false,
	frameRef,
	lobby,
	reportSlot,
	onReveal,
	facts,
}: {
	/** The simulated battle and who won it, in words. For a `secret` opponent it is only how the battle starts. */
	battle: { log: BattleLog; winner: Winner; result: string };
	/** The player doesn't know who they are up against: there is no simulation to watch before they have fought them. */
	secret?: boolean;
	/**
	 * The opponent is a hidden one: how the simulation ends is not written over the phone, unless the player goes to see it after their own
	 * battle. Unlike `secret` it stays so in a rematch, when they have met the opponent.
	 */
	hushed?: boolean;
	/** It is still being simulated: `battle` is only how it starts. The player can fight it already. */
	pending?: boolean;
	/** The same battle, for the player to fight as the first side. */
	newDuel: () => Duel;
	onPlayed?: (winner: Winner) => void;
	/** Finds another opponent at random, and fights it. */
	onNext?: () => void;
	teams: Lineups;
	gamemaster: Record<string, IGamemasterPokemon>;

	moveName: (moveId: string) => string;
	/** The player asked for this fight already: it starts by itself. */
	fightNow?: boolean;
	frameRef: RefObject<HTMLDivElement | null>;
	/** What there is to see until the battle begins. */
	lobby: Lobby;
	/** Where on the page the report of the battle goes. */
	reportSlot: HTMLElement | null;
	/** Shows a `secret` opponent. */
	onReveal?: () => void;
	/** What else there is to know about the simulated battle. */
	facts?: ReactNode;
}) => {
	const { t, i18n } = useTranslation(['battle', 'teams', 'pokemonDetail']);
	const { log: battleLog, winner: battleWinner, result: battleResult } = battle;
	const simulated = useMemo<Show>(
		() => ({
			log: battleLog,
			winner: battleWinner,
			result: battleResult,
			script: buildScript(battleLog),
			played: false,
		}),
		[battleLog, battleWinner, battleResult]
	);
	const [played, setPlayed] = useState<Played>();
	/** Whether the battle looked at is the one the player fought, rather than the simulated one. */
	const [own, setOwn] = useState(false);
	const [duel, setDuel] = useState(() => (fightNow ? newDuel() : undefined));
	const [ask, setAsk] = useState<Ask>();
	/** What the buttons of the duel show, in one word that only changes when they do. */
	const [, setHud] = useState('');
	const shown = own && played ? played : simulated;
	const { script } = shown;
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const sliderRef = useRef<HTMLInputElement>(null);
	const clockRef = useRef<HTMLSpanElement>(null);
	const aheadRef = useRef<HTMLSpanElement>(null);
	/** The small timeline is being dragged: until it is let go of it is where the finger is, between two ticks too. */
	const draggedRef = useRef(false);
	const viewRef = useRef<Painter | undefined>(undefined);
	/** How high the stage is, for as wide as it is: the buttons of the player go by it. */
	const [tall, setTall] = useState(852);
	/** The pictures are in (or are not coming): until then the clock waits. */
	const readyRef = useRef(false);
	const visibleRef = useRef(true);
	const qualityRef = useRef(2);

	const [playing, setPlaying] = useState(fightNow);
	/** Not begun yet (the lobby is on the screen), or over: the stage asks what to do. */
	const [fought, setFought] = useState(everFought);
	const [resting, setResting] = useState<'before' | 'after' | false>(playing ? false : 'before');
	const msRef = useRef(0);
	const [speed, setSpeed] = useState(lastSpeed);
	const [pace, setPace] = useState(lastPace);
	const [auto, setAuto] = useState(() => readPersistentValue(ConfigKeys.AutoAttack) !== 'false');
	const changeAuto = (on: boolean) => {
		setAuto(on);
		writePersistentValue(ConfigKeys.AutoAttack, String(on));
	};
	/** Where the battle on the phone is, in turns: the report follows it. */
	const [turn, setTurn] = useState(0);
	/** The moment that is marked, on the report's timeline or on the one under the phone. */
	const [look, setLook] = useState<number>();
	/** The phone is only out of its lobby to show that moment. */
	const peeking = useRef(false);

	const caps = (text: string) => text.toLocaleUpperCase(i18n.language);
	const texts: Omit<StageText, 'result' | 'turned' | 'using' | 'used' | 'stat' | 'percent'> = {
		cp: t('teams:builder.cp'),
		atk: t('pokemonDetail:hero.stats.atk'),
		def: t('pokemonDetail:hero.stats.def'),
		strong: caps(t('battle:superEffective')),
		weak: caps(t('battle:notEffective')),
		blocked: caps(t('battle:stage.blocked')),
		strongLabel: caps(t('battle:stage.strong')),
		weakLabel: caps(t('battle:stage.weak')),
		incoming: t('battle:stage.incoming'),
		useShield: t('battle:stage.useShield'),
		shieldUp: t('battle:stage.shieldUp'),
		noShields: t('battle:stage.noShields'),
		notNow: caps(t('battle:stage.notNow')),
		next: t('battle:stage.next'),
		ready: t('battle:stage.ready'),
		excellent: t('battle:stage.excellent'),
		go: t('battle:stage.go'),
		whose: [t('battle:yourPokemon'), t('battle:team.rival')],
	};
	/** The game's own words for it, which it has for up to three stages. */
	const stat: StageText['stat'] = (which, by) => {
		const said = { stat: which === 'attack' ? t('battle:buff.attack') : t('battle:buff.defense') };
		const stages = Math.abs(by);
		if (stages === 1) return by > 0 ? t('battle:buff.up1', said) : t('battle:buff.down1', said);
		if (stages === 2) return by > 0 ? t('battle:buff.up2', said) : t('battle:buff.down2', said);
		return by > 0 ? t('battle:buff.up3', said) : t('battle:buff.down3', said);
	};
	/** What the game says of these, where it says something. */
	const turned: StageText['turned'] = (by, name, formId) => {
		switch (by) {
			case 'blade':
				return t('battle:form.blade', { name });
			case 'shield':
				return t('battle:form.shield', { name });
			case 'busted':
				return t('battle:form.busted', { name });
			case 'shell':
				return t('battle:form.shell', { name });
			case 'hungry':
				return t('battle:form.hungry');
			case 'full':
				return t('battle:form.full');
			case 'caught':
				return t('battle:form.caught', { name, prey: cleanName(gamemaster[preyOf(formId) ?? '']?.speciesName ?? '') });
			default:
				return undefined;
		}
	};
	const using = (name: string, move: string) => t('battle:stage.using', { name, move });
	const used = (name: string, move: string) => t('battle:stage.used', { name, move });
	const percent = useMemo(() => {
		const format = new Intl.NumberFormat(i18n.language, { style: 'percent' });
		return (share: number) => format.format(share);
	}, [i18n.language]);
	const duelResult = (winner: Winner) =>
		winner === null ? t('battle:draw') : winner === 0 ? t('battle:duel.won') : t('battle:duel.lost');
	// what the clock and the drawing read, always as it is now, without starting over when a parent draws again
	const now = {
		teams,
		gamemaster,
		moveName,
		texts,
		shown,
		duel,
		duelResult,
		/** The same, the way the game says it. */
		duelShout: (winner: Winner) =>
			winner === null ? t('battle:draw') : winner === 0 ? t('battle:stage.won') : t('battle:stage.lost'),
		caps,
		turned,
		using,
		used,
		stat,
		percent,
		onPlayed,
	};
	const nowRef = useRef(now);
	useLayoutEffect(() => {
		nowRef.current = now;
	});

	/** Puts the small timeline that far along. */
	const stand = (along: number) => {
		if (sliderRef.current) sliderRef.current.value = String(along * Number(sliderRef.current.max));
		aheadRef.current?.style.setProperty('--seen', String(along));
	};
	const draw = useCallback(() => {
		const view = viewRef.current;
		const { shown, duel, duelShout } = nowRef.current;
		const { log, script } = duel ?? shown;
		const ms = duel?.ms ?? msRef.current;
		if (view && visibleRef.current) {
			const { stage } = view;
			stage.log = log;
			stage.script = script;
			if (duel) {
				const { ask, shielding, called, pressed } = duel;
				stage.player = { ask, shielding, called, pressed };
			} else stage.player = undefined;
			// whoever they are up against: only a simulation names the move before it is thrown
			stage.unannounced = duel !== undefined || shown.played;
			stage.winner = duel ? (duel.winner ?? null) : shown.winner;

			stage.cheer = !(duel !== undefined || shown.played) || stage.winner === 0;
			stage.text.result = duel || shown.played ? duelShout(stage.winner) : shown.result;
			view.ctx.setTransform(view.scale, 0, 0, view.scale, 0, 0);
			drawStage(view.ctx, stage, view.screen, ms);
		}
		if (duel) return;
		// the timeline is the battle's own: it goes on a turn at a time, and stands still for everything that is only there to see
		const turns = Math.floor(turnAt(script, log, ms));
		const clock = turnClock(turns);
		sliderRef.current?.setAttribute('aria-valuetext', clock);
		if (!draggedRef.current) stand(turns / lengthOf(log));
		if (clockRef.current && clockRef.current.textContent !== clock) clockRef.current.textContent = clock;
		setTurn(turns);
	}, []);

	/** How many pixels of the canvas one of the stage's is, and how high the stage is then. */
	const measure = useCallback((canvas: HTMLCanvasElement) => {
		const density = Math.min(window.devicePixelRatio || 1, qualityRef.current);
		return {
			scale: (canvas.clientWidth * density) / STAGE_W,
			height: canvas.clientHeight * (STAGE_W / canvas.clientWidth),
		};
	}, []);
	/** Fits the drawing to the canvas' size on the page: the park and the Pokémon are painted again at that size. */
	const fit = useCallback(async () => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext('2d', { alpha: false });
		// (held sideways there is nothing to see, and it will be as big as before when it is turned back)
		if (!canvas || !ctx || canvas.clientWidth === 0 || isSideways()) return;
		const { teams, gamemaster, moveName, texts, caps, turned, using, used, stat, percent, shown } = nowRef.current;
		const css = getComputedStyle(canvas);

		const { scale, height } = measure(canvas);
		canvas.width = Math.round(STAGE_W * scale);
		canvas.height = Math.round(height * scale);
		setTall(height);

		const keyOf = (formId: string, view: View) => `${view}|${Math.round(spriteSize(height, view) * scale)}|${formId}`;
		const asked = new Map<string, Promise<void>>();
		/** A form the app has no Pokémon for (a busted Mimikyu) is the one it belongs to, with a picture of its own. */
		const pokemonOf = (formId: string, side: Side, slot: number) => gamemaster[formId] ?? teams[side][slot].pokemon;
		const makeOne = async (formId: string, view: View, side: Side, slot: number) => {
			const key = keyOf(formId, view);
			const pokemon = pokemonOf(formId, side, slot);
			const first = firstForm(formId);
			const [image, back] = await Promise.all([
				loadPokemon(pokemon, formId),
				view === 'back' ? loadBack(pokemon) : undefined,
				// it is measured by that one
				first === formId ? undefined : bringSprite(first, view, side, slot),
			]);
			const px = Math.round(spriteSize(height, view) * scale);
			if (!image) return;
			await inTurn(() => {
				// the page may have gone on to another battle
				if (!viewRef.current || sprites.has(key)) return;
				sprites.set(key, makeSprite(image, px, back, first === formId ? undefined : sprites.get(keyOf(first, view))));
			});
		};
		const bringSprite = (formId: string, view: View, side: Side, slot: number): Promise<void> => {
			const key = keyOf(formId, view);
			if (sprites.has(key)) return Promise.resolve();
			let coming = asked.get(key);
			if (!coming) asked.set(key, (coming = makeOne(formId, view, side, slot)));
			return coming;
		};

		const lineUp = (fighter: Fighter): StagePokemon => ({
			name: plainName(fighter),
			cp: fighter.cp,
			formId: fighter.pokemon.speciesId,
			shadow: fighter.pokemon.isShadow,
			charged: fighter.charged,
		});
		const view: Painter = {
			ctx,
			scale,
			screen: {
				height,
				inset: (Number.parseFloat(css.scrollMarginTop) || 0) * (STAGE_W / canvas.clientWidth),
				// a stage that is only resized keeps its pictures: no blink of an empty park
				backgrounds: viewRef.current?.screen.backgrounds ?? parksFor(height, scale),
			},
			stage: {
				...shown,
				player: undefined,
				unannounced: false,
				cheer: true,
				teams: [teams[0].map(lineUp), teams[1].map(lineUp)],
				moveName,
				caps,
				typesOf: (formId, side, slot) => pokemonOf(formId, side, slot).types.map((type) => String(type).toLowerCase()),
				effect: (type, against) => {
					const k = getEffectiveness(type.toLowerCase(), [...against]);
					return k > 1.1 ? 'strong' : k < 0.9 ? 'weak' : undefined;
				},
				sprite: (formId, kind, side, slot) => {
					const sprite = sprites.get(keyOf(formId, kind));
					// a form nobody expected: until its picture is in, the one it had before
					if (!sprite) void bringSprite(formId, kind, side, slot);
					return sprite ?? sprites.get(keyOf(firstForm(teams[side][slot].pokemon.speciesId), kind));
				},
				typeIcon: (type, tone) => typeIcon(type.toLowerCase(), tone),
				art: viewRef.current?.stage.art ?? {},
				text: { ...texts, turned, using, used, stat, percent, result: shown.result },
				font: css.fontFamily,
				calm: calmPlease(),
			},
		};
		viewRef.current = view;
		draw();

		// every form either side takes, however it is seen, and every type there is on the stage
		const jobs: Array<Promise<unknown>> = [400, 700, 900].map((weight) =>
			document.fonts.load(`${weight} 20px ${css.fontFamily}`).catch(() => undefined)
		);
		const types = new Set<string>();
		const forms = new Set<string>();
		for (const side of [0, 1] as const) {
			const bring = (formId: string, slot: number) => {
				forms.add(formId);
				const kinds: Array<View> = side === 0 ? ['back', 'close', 'card'] : ['front', 'close'];
				for (const kind of kinds) jobs.push(bringSprite(formId, kind, side, slot));
				for (const type of view.stage.typesOf(formId, side, slot)) types.add(type);
			};
			teams[side].forEach(({ pokemon, charged }, slot) => {
				for (const formId of formsOf(pokemon.speciesId)) bring(formId, slot);
				if (pokemon.speciesId === 'cramorant') {
					for (const prey of PREYS) {
						forms.add(prey);
						jobs.push(bringSprite(prey, 'thrown', side, slot));
					}
				}
				for (const move of charged) types.add(move.type.toLowerCase());
			});
			for (const { after } of [{ after: shown.log.start }, ...shown.log.entries])
				bring(after[side].formId, after[side].slot);
		}
		// those of the battle before, and of a size the phone no longer has
		const size = VIEWS.map((view) => keyOf('', view));
		sizes = [size, ...sizes.filter((other) => other.join() !== size.join())].slice(0, SIZES);
		const kept = new Set(sizes.flat());
		for (const [key, sprite] of sprites) {
			const name = key.lastIndexOf('|') + 1;
			if (forms.has(key.slice(name)) && kept.has(key.slice(0, name))) continue;
			sprites.delete(key);
			letGo(sprite);
		}
		for (const type of types) jobs.push(loadTypeIcon(type));
		const dress = async () => {
			view.stage.art = await loadStageArt(teams[1][0].name);
			const parks = parksFor(height, scale);
			for (const camera of ['field', 'close'] as const) await inTurn(() => parks[camera]);
			view.screen.backgrounds = parks;
		};
		jobs.push(dress());
		await Promise.race([Promise.all(jobs), new Promise((resolve) => window.setTimeout(resolve, 5000))]);
		readyRef.current = true;
		if (viewRef.current === view) draw();
	}, [draw, measure]);
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const resized = () => {
			const view = viewRef.current;
			const { scale, height } = measure(canvas);
			// a phone that is turned back upright: it is as big as it was, and everything is still there
			if (view?.scale === scale && view.screen.height === height) draw();
			else void fit();
		};
		let wide = window.innerWidth;
		let settling = 0;
		const sizes = new ResizeObserver(() => {
			window.clearTimeout(settling);
			if (wide === window.innerWidth) {
				resized();
				return;
			}
			wide = window.innerWidth;
			settling = window.setTimeout(resized, SETTLED_MS);
		});
		sizes.observe(canvas);
		const sight = new IntersectionObserver(([entry]) => {
			visibleRef.current = entry.isIntersecting;
			if (entry.isIntersecting) draw();
		});
		sight.observe(canvas);
		return () => {
			window.clearTimeout(settling);
			sizes.disconnect();
			sight.disconnect();
			viewRef.current = undefined;
		};
	}, [fit, draw, measure]);

	// another language: the same battle, painted again
	const paintKey = [...Object.values(texts), ...teams.flat().flatMap((f) => f.charged.map((m) => m.name))].join('|');
	useEffect(() => {
		if (viewRef.current) void fit();
	}, [paintKey, fit]);
	useEffect(() => draw(), [shown, duel, draw]);

	useEffect(() => {
		if (!playing) return;
		let frame = 0;
		let last = 0;
		let slow = 0;
		const tick = (time: number) => {
			frame = requestAnimationFrame(tick);
			const passed = last ? time - last : 0;
			// sixty pictures a second are plenty, however fast the display is
			if (last && passed < 12) return;
			last = time;
			if (!readyRef.current) return;
			// a device that can't keep up gets a picture with fewer pixels rather than one that stutters
			slow = passed > 30 && passed < 200 ? slow + 1 : Math.max(0, slow - 0.5);
			if (slow > 14 && qualityRef.current > 1) {
				qualityRef.current = 1;
				slow = 0;
				void fit();
			}
			// a tab that was in the background goes on from where it was
			const step = Math.min(passed, 100);
			let over: boolean;
			if (duel) {
				duel.auto = auto;
				duel.tick(step * pace);
				setAsk(duel.ask);
				const { switchWait, slot, canCall, canThrow, answerable, log } = duel;
				const team = log.entries.at(-1)?.after[0].team;
				setHud([Math.ceil(switchWait / 1000), slot, canCall, canThrow, answerable, team].join());
				over = duel.finished;
			} else {
				msRef.current = Math.min(script.duration, msRef.current + step * speed);
				over = msRef.current >= script.duration;
			}
			draw();
			if (!over) return;
			// once: the page may take longer than a picture to notice
			cancelAnimationFrame(frame);
			setPlaying(false);
			setResting('after');
			if (duel) {
				const { log, script, winner = null, idleTurns } = duel;
				msRef.current = script.duration;
				setPlayed({
					played: true,
					log,
					script,
					idleTurns,
					winner,
					result: nowRef.current.duelResult(winner),
				});
				setOwn(true);
				setLook(undefined);
				setDuel(undefined);
				everFought = true;
				setFought(true);
				nowRef.current.onPlayed?.(winner);
			}
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [playing, speed, pace, auto, script, duel, draw, fit]);

	const show = () => frameRef.current?.scrollIntoView({ block: 'nearest', behavior: calmPlease() ? 'auto' : 'smooth' });
	/** A battle to play, or the one to watch: the player's own or the simulated one, from a turn on. */
	const start = (what: { duel?: Duel; own?: boolean; from?: number | undefined }) => {
		show();
		msRef.current = what.from ? momentOf((what.own && played ? played : simulated).script, what.from) : 0;
		setDuel(what.duel);
		setAsk(undefined);
		if (what.duel) setLook(undefined);
		else setOwn(!!what.own);
		peeking.current = false;
		setResting(false);
		setPlaying(true);
	};
	const toggle = () => {
		peeking.current = false;
		if (!playing && !duel && (resting || msRef.current >= script.duration)) {
			start({ own });
			return;
		}
		if (!playing) show();
		setPlaying(!playing);
	};
	/** Back to where it all started. */
	const stop = () => {
		peeking.current = false;
		msRef.current = 0;
		setPlaying(false);
		setDuel(undefined);
		setAsk(undefined);
		setResting('before');
	};
	const seek = (ms: number, play: boolean) => {
		// a battle has no moments between two of its ticks
		msRef.current = Math.max(0, Math.min(script.duration, Math.round(ms / TURN_MS) * TURN_MS));
		setResting(false);
		setPlaying(play);
		draw();
	};

	const pause = useCallback(() => setPlaying(false), []);
	useSideways(pause);
	/** On a phone the battle has the whole screen, and the page under it stays where it is. Elsewhere the bottom bar makes room. */
	const live = duel !== undefined;
	useEffect(() => {
		if (!live) return;
		document.documentElement.toggleAttribute('data-battle', true);
		// once more, now that the phone has the size it is played at
		frameRef.current?.scrollIntoView({ block: 'nearest', behavior: calmPlease() ? 'auto' : 'smooth' });
		return () => void document.documentElement.toggleAttribute('data-battle', false);
	}, [live, frameRef]);
	const inLobby = resting === 'before' && !duel;
	const names = teams.map((team) => team.map((f) => f.name).join(', '));
	const fight = () => start({ duel: newDuel() });
	const simulate = secret || pending ? undefined : () => start({});
	/** The phone shows the battle the report is about: they go through it together. */
	const together = !inLobby && !duel;
	/** Marks a moment, and the phone shows it. Without the mark, the phone goes back to where it only left for that. */
	const lookAt = (turns: number | undefined) => {
		setLook(turns);
		if (duel) return;
		if (turns === undefined) {
			if (peeking.current && !playing) stop();
			return;
		}
		if (inLobby) peeking.current = true;
		// all the way to the right is how it ended
		seek(turns >= lengthOf(shown.log) ? script.duration : momentOf(script, turns), false);
	};
	/**
	 * The phone over the report is taller out of its lobby. What is under the finger stays there all the same: most browsers see to
	 * that themselves, and for those that don't it is scrolled by as much.
	 */
	const stageRef = useRef<HTMLDivElement>(null);
	const heldRef = useRef<number>(undefined);
	const holdStill = () => {
		if (!CSS.supports('overflow-anchor', 'auto')) heldRef.current = stageRef.current?.getBoundingClientRect().bottom;
	};
	useLayoutEffect(() => {
		const held = heldRef.current;
		heldRef.current = undefined;
		if (held !== undefined && stageRef.current)
			window.scrollBy(0, stageRef.current.getBoundingClientRect().bottom - held);
	});
	const scrub = useScrub({
		onTap: ({ along }) => lookAt(Math.round(along * lengthOf(shown.log))),
		onDrag: (along) => {
			const turns = Math.round(along * lengthOf(shown.log));
			draggedRef.current = true;
			sliderRef.current!.step = 'any';
			if (turns !== look || playing) lookAt(turns);
			stand(along);
		},
		onDrop: () => {
			draggedRef.current = false;
			sliderRef.current!.step = '1';
			draw();
		},
	});
	// the next battle's takes as much room until it is there, so that nothing on the page moves
	useEffect(() => {
		if (!reportSlot) return;
		const sizes = new ResizeObserver(() => {
			if (reportSlot.offsetHeight > 0) reportSlot.style.setProperty('--held', `${reportSlot.offsetHeight}px`);
		});
		sizes.observe(reportSlot);
		return () => sizes.disconnect();
	}, [reportSlot]);
	const versus = useMemo(
		() =>
			played && !secret && !pending ? compareToAI(ratingsOf(played.log)[0], ratingsOf(simulated.log)[0]) : undefined,
		[played, simulated, secret, pending]
	);
	const ownBattle: OwnBattle | undefined = played && {
		shown: own,
		onShow: (mine) => {
			if (mine === own) return;
			// a battle that is being played goes on
			if (!duel) stop();
			setLook(undefined);
			setOwn(mine);
		},
		versus,
	};
	const report = secret ? (
		onReveal && <HiddenReport sides={lobby.sides} onReveal={onReveal} onPlay={fight} />
	) : pending ? (
		<BattleWait />
	) : (
		<BattleReport
			log={shown.log}
			winner={shown.winner}
			result={shown.result}
			titles={[lobby.sides[0].title, lobby.sides[1].title]}
			teams={teams}
			moveName={moveName}
			turned={turned}
			at={together ? turn : look}
			pinned={look}
			onLook={(turns) => {
				holdStill();
				lookAt(turns);
			}}
			onWatch={(from) => start({ own, from })}
			onPlay={fight}
			own={ownBattle}
		>
			{own && played ? <DuelReview teams={teams} played={played} simulated={simulated} /> : facts}
		</BattleReport>
	);

	const keys =
		teams[0].length > 1
			? auto
				? t('battle:team.keysAuto')
				: t('battle:team.keys')
			: auto
				? t('battle:duel.keysAuto')
				: t('battle:duel.keys');
	/** The third Charged Move of a Mega Pokémon has a key of its own. */
	const middle = teams[0].flatMap(({ charged }) => charged.filter((_, i) => movePlaces(charged)[i].key === MIDDLE_KEY));
	const label = playing ? t('battle:pause') : duel ? t('battle:duel.resume') : t('battle:play');
	return (
		<>
			<div ref={stageRef} className='r-bt-stage'>
				<div>
					{(!hushed || (played && (own || !duel))) && (
						<Outcome
							log={shown.log}
							winner={shown.winner}
							result={shown.result}
							own={ownBattle}
							pending={!shown.played && (secret || pending)}
						/>
					)}
					<PhoneFrame lobby={inLobby} live={live} frameRef={frameRef}>
						<canvas
							ref={canvasRef}
							role='img'
							aria-label={`${names[0]} – ${names[1]}${duel ? '' : `. ${shown.result}`}`}
							aria-hidden={inLobby || undefined}
						/>
						{inLobby ? (
							<BattleLobby
								{...lobby}
								onFight={fight}
								onWatch={simulate}
								onNext={fought ? onNext : undefined}
								pending={pending}
							/>
						) : duel && playing ? (
							<DuelPad duel={duel} ask={ask} team={teams[0]} height={tall} onPause={pause} />
						) : resting || duel ? (
							<div className='r-bt-menu' data-paused={duel ? '' : undefined}>
								{duel ? (
									<>
										<button type='button' onClick={toggle}>
											{t('battle:duel.resume')}
										</button>
										<button type='button' onClick={stop}>
											{t('battle:duel.stop')}
										</button>
									</>
								) : (
									<>
										{own && (
											<button type='button' onClick={fight}>
												{t('battle:duel.again')}
											</button>
										)}
										{!own && (
											<button type='button' onClick={fight}>
												{t('battle:duel.play')}
											</button>
										)}
										{onNext && (
											<button type='button' onClick={onNext}>
												{t('battle:team.newRival')}
											</button>
										)}
										{simulate && (
											<button type='button' onClick={simulate}>
												{t('battle:duel.watch')}
											</button>
										)}
									</>
								)}
							</div>
						) : (
							<button type='button' className='r-bt-pad' tabIndex={-1} aria-hidden='true' onClick={toggle} />
						)}
						{/* in sight for as long as the player's battle is, whatever is going on in it */}
						{!inLobby && (!!duel || own) && <AutoSwitch on={auto} onChange={changeAuto} />}
						{/* the menu and the lobby have it too: it is there whatever the phone shows, but for a battle that is being played */}
						{!resting && !duel && fought && onNext && (
							<button type='button' className='r-bt-auto r-bt-again' onClick={onNext}>
								{t('battle:team.newRival')}
							</button>
						)}
					</PhoneFrame>

					{/* the phone shows everything else there is to do */}
					{(inLobby || duel) && (
						<p className='r-bt-keys'>{[keys, ...middle.map(({ name }) => `${MIDDLE_KEY}: ${name}`)].join(' ')}</p>
					)}
					{!inLobby && (
						<div className='r-bt-player'>
							{!duel && (
								<>
									<div className='r-bt-timeline' {...scrub}>
										<Lane show={shown} side={0} />
										<Lane show={shown} side={1} />
										<span className='r-bt-ahead' ref={aheadRef} aria-hidden='true' />
										<input
											ref={sliderRef}
											type='range'
											min={0}
											max={lengthOf(shown.log)}
											step={1}
											defaultValue={0}
											aria-label={t('battle:position')}
											onChange={(e) => lookAt(Number(e.target.value))}
										/>
									</div>
									<span className='r-bt-clock' ref={clockRef}>
										{turnClock(0)}
									</span>
								</>
							)}
							<button type='button' className='r-bt-play' aria-label={label} title={label} onClick={toggle}>
								<PlayIcon playing={playing} />
							</button>
							<span className='r-bt-tools'>
								<button
									type='button'
									className='r-bt-speed'
									aria-label={`${t('battle:speed')}: ${duel ? pace : speed}×`}
									title={t('battle:speed')}
									onClick={() => {
										if (duel) {
											lastPace = PACES[(PACES.indexOf(pace) + 1) % PACES.length];
											setPace(lastPace);
										} else {
											lastSpeed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
											setSpeed(lastSpeed);
										}
									}}
								>
									{duel ? (pace === 0.5 ? '½' : pace) : speed}×
								</button>
								<button
									type='button'
									className='r-bt-leave'
									aria-label={t('battle:duel.stop')}
									title={t('battle:duel.stop')}
									onClick={stop}
								>
									<svg viewBox='0 0 24 24' aria-hidden='true'>
										<path d='M6 6h12v12H6z' />
									</svg>
								</button>
							</span>
						</div>
					)}
				</div>
			</div>

			{reportSlot && createPortal(report, reportSlot)}
		</>
	);
};
