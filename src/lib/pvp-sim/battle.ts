import { type ActionLogicBattle, decideAction, wouldShield } from './action-logic';
import { calculateDamage } from './damage';
import type { BattleLink, SimPokemon } from './pokemon';
import { type BattleAction, createAction, hasMoveTag, type SimMove } from './types';

const DELTA_TIME = 500;
const CHARGED_MINIGAME_TIME = 10000;
/** A move that nobody charges, and that comes at once (Gulp Missile), takes less. */
const INSTANT_MOVE_TIME = 3000;
/** A battle that hasn't ended after this long (ms of simulated time) is called off. */
const MAX_BATTLE_TIME = 240000;
/** …and one that is played: what the game's own settings say (`COMBAT_SETTINGS`, December 2026), as for the switches. */
export const MAX_DUEL_TIME = 270000;
/**
 * After a switch, how long it is until the next one, in milliseconds. One forced by a faint doesn't count. As in the game, and in the
 * battles PvPoke lets one play, this clock goes on during Charged Moves (see `sceneTime`) and while someone picks who comes in for a Pokémon
 * that fainted. What only takes time to be seen (a Pokémon falling, or coming out, or changing its form) is not counted, as there.
 */
export const SWITCH_TIME = 45000;
/** How long a Charged Move holds up the battle, from when it is called until both can go on… */
export const sceneTime = (instant: boolean) => (instant ? INSTANT_MOVE_TIME : CHARGED_MINIGAME_TIME);
/** …and the last part of that, once it has hit. */
const AFTERMATH_TIME = 2000;
/** Switches come before anything else that happens in a turn… */
const SWITCH_PRIORITY = 20;
/** …except right after a Charged Move: then the Fast Moves that were waiting for it to be over land first. */
const FREE_SWITCH_PRIORITY = SWITCH_PRIORITY - 40;

export type Side = 0 | 1;

/** One side of a battle at some moment: the Pokémon it has on the field, and its team. */
export interface SideState {
	/** Which of its team is on the field, by its place in it. */
	slot: number;
	hp: number;
	energy: number;
	shields: number;
	/** Attack and Defense stages, −4 to 4. */
	buffs: [number, number];
	/** The form it is in (Aegislash, Mimikyu… change mid-battle). */
	formId: string;
	/** The HP of everyone in the team. */
	team: ReadonlyArray<number>;
}

interface LogEntry {
	/** The turn (from 1, half a second each) it happened on. */
	turn: number;
	actor: Side;
	/** What both sides looked like right after it. */
	after: [SideState, SideState];
	/** How much of the wait for the next switch passed while a `duel` stood still for it, in milliseconds, if it did. */
	counts?: number;
}
/** A move that landed. */
export interface MoveEntry extends LogEntry {
	category: 'fast' | 'charged';
	/** The turn it was started on. */
	startTurn: number;
	moveId: string;
	type: string;
	/** HP it took off. */
	damage: number;
	shielded: boolean;
}
/** A Pokémon that came in: instead of one its trainer took back, or of one that had fainted (at the end of `turn`). */
export interface SwitchEntry extends LogEntry {
	category: 'switch';
	slot: number;
	fainted: boolean;
}
export type BattleLogEntry = MoveEntry | SwitchEntry;
export interface BattleLog {
	start: [SideState, SideState];
	entries: Array<BattleLogEntry>;
	/** How many turns the battle took. */
	turns: number;
}

/** Someone playing one side of a battle themselves, for `SimBattle.duel`. */
export interface Duelist {
	side: Side;
	/** What they do now that they can act: a Fast Move, the Charged Move in a slot, or nothing this turn. */
	act: () => 'fast' | number | undefined;
	/** The Charged Move they have called during a turn they had begun doing nothing in, or a Fast Move, if any. */
	call?: () => number | undefined;
	/** The teammate they switch to now that they can, by its place in the team, if any: asked as a turn begins, and again as it ends. */
	swap?: () => number | undefined;
	/** How long they have just taken to pick who comes in for one that fainted, in milliseconds. */
	picked?: () => number;
}

/** Who plays a side of a `duel` that no person does: PvPoke's battle AI (`training-ai.ts`). */
export interface Coach {
	/** Judges the matchup anew: something about it has changed. */
	evaluate: () => void;
	/** What it does in a turn it can act in; `undefined` is a Fast Move. */
	act: () => BattleAction | undefined;
	/** Who comes in for the one that fainted, by their place in the team… */
	next: () => number;
	/** …and how long it takes to send them in, in milliseconds. */
	pickTime: () => number;
	/** Whether it shields the Charged Move that is coming. It isn't told which one that is. */
	shields: () => boolean;
}

export interface Match {
	/** Without one, the AI plays both sides. */
	player?: Duelist;
	/** Who plays each side that isn't the player's. */
	coaches: readonly [Coach | undefined, Coach | undefined];
	/** A random number from 0 to 1: a duel is not the same twice. */
	random: () => number;
}

/** Where a duel stands still: a turn is about to begin or to end, or something is asked of the player (see `SimBattle.duel`). */
export interface DuelStep {
	kind: 'turn' | 'end' | 'shield' | 'replace';
	/** The Charged Move thrown at the player. */
	move?: SimMove;
}
/**
 * PvPoke's `Battle`. `simulate` is its simulate mode: a deterministic,
 * turn-by-turn 1v1 between two Pokémon, each driven by the decision AI in
 * `action-logic.ts`. No timeline — just the mechanics that decide who wins and
 * by how much.
 *
 * `duel` is its emulate mode, what one plays there under "Training": between
 * teams, with switches, against its battle AI (`training-ai.ts`). There,
 * everything goes by timers in real time; here, by the same half seconds, but
 * whoever runs it says when each of them comes. These things are not as there,
 * but as in the game:
 * - The higher Attack always goes first, and with the same Attack chance
 *   decides. There, one of the two players has one more priority, each in
 *   every other match, which weighs as much as the higher Attack.
 * - Whether a Pokémon that has just been knocked out by a Charged Move still
 *   gets to throw its own (it doesn't) is not settled for the whole match by
 *   the Attack of the first two.
 * - A Minior begins in its shell. There, it does only in simulate mode.
 * - It is over after 4:30. There, only what is simulated ends, after 4 minutes: what one plays goes on for as long as it takes.
 * - A Charged Move or a switch called in the middle of a turn still counts in it. There, a turn is only taken half a second after the last
 *   one, and what was tapped last counts: it comes instead of the Fast Move that was to begin, also with its auto-tap on.
 *
 * Nor are its accidents. These are from its AI thinking with the real
 * Pokémon, in battles that leave traces on them:
 * - When the AI's 45 s are over, neither Pokémon moves in that turn.
 * - Who comes in again can be held up by a cooldown from long ago.
 * - A Pokémon knocked out by a Charged Move can still land a Fast Move.
 * - Those battles go by the Great League's CP limit in every league, which
 *   gives an Aegislash the stats of another level from then on.
 * - A Mimikyu's Defense falls again and again once its disguise is busted.
 * - A Minior whose shell breaks can work out its moves against itself.
 *
 * And these, from how it changes a form, goes on with a turn, or ends the
 * battle:
 * - Morpeko's other Aura Wheel keeps the damage it had against whoever was
 *   there when it changed.
 * - With the player down to one Pokémon, the AI's first one left comes in
 *   at once for one that fainted, whoever it had picked.
 * - A Gulp Missile waits for the other one's Charged Move of that turn.
 * - When the last two faint together it is a loss, and not a draw.
 *
 * And one is ours: nobody else can switch in the very turn someone comes in
 * for a Pokémon that fainted, but from the next one on.
 */
export class SimBattle implements BattleLink, ActionLogicBattle {
	/** The two on the field. */
	private pokemon: [SimPokemon | null, SimPokemon | null] = [null, null];
	/** Everyone on each side, the one that starts first, and the place of the one on the field. */
	private teams: [ReadonlyArray<SimPokemon>, ReadonlyArray<SimPokemon>] = [[], []];
	private slots: [number, number] = [0, 0];
	/** How long it is until each side can switch (again), in milliseconds. */
	private switchWaits: [number, number] = [0, 0];
	private turns = 1;
	private lastProcessedTurn = 0;
	private time = 0;
	private usePriority = false;
	private turnActions: Array<BattleAction> = [];
	private queuedActions: Array<BattleAction> = [];
	private previousTurnActions: Array<BattleAction> = [];
	private actionIndex = 0;
	private roundChargedMoveUsed = 0;
	private roundShieldUsed = false;
	private roundFormAnimation = false;
	/** Set only while `record` runs: the log is an observer, it never takes part in the battle. */
	private log: BattleLog | undefined;
	/** Set only in a `duel`: who plays, and whether the Charged Move that is coming is shielded. */
	private match: Match | undefined;
	private shielding = false;
	/** Whether a Charged Move was the last thing to happen in a turn of a `duel`. */
	private thrownLast = false;
	/**
	 * Who goes first when both throw a Charged Move with the same Attack. PvPoke's simulator doesn't ask: both hit, also the one of a
	 * Pokémon that has just been knocked out by the other. Its ratings are made that way, so `simulate` does the same. In the game it is
	 * decided by chance, and whoever is knocked out doesn't get to attack: so it is in a battle that is shown or played.
	 */
	private toss: (() => Side) | undefined;

	getOpponent(index: number): SimPokemon | null {
		return index === 0 ? this.pokemon[1] : this.pokemon[0];
	}

	/** The Pokémon a side has on the field. */
	getActive(side: Side): SimPokemon {
		return this.pokemon[side]!;
	}

	getTeam(side: Side): ReadonlyArray<SimPokemon> {
		return this.teams[side];
	}

	/** The places in its team of the Pokémon a side can still send in. */
	getReserves(side: Side): Array<number> {
		const reserves: Array<number> = [];
		this.teams[side].forEach((poke, slot) => {
			if (slot !== this.slots[side] && poke.hp > 0) reserves.push(slot);
		});
		return reserves;
	}

	/** How long it is until a side can switch, in milliseconds. */
	getSwitchWait(side: Side): number {
		return this.switchWaits[side];
	}

	/** Lets the clock of the switches go on for half a second. The AI thinks again once it can switch. Only a `duel` has any of that. */
	private passSwitchTime() {
		if (!this.match) return;
		const waits = this.switchWaits;
		for (const side of [0, 1] as const) {
			const ends = waits[side] > 0 && waits[side] <= DELTA_TIME;
			waits[side] = Math.max(0, waits[side] - DELTA_TIME);
			if (ends) this.match.coaches[side]?.evaluate();
		}
	}

	/** The battle stands still for so long, and only what is counted in time goes on. */
	private standStill(time: number) {
		for (let passed = 0; passed < time; passed += DELTA_TIME) {
			for (const poke of this.pokemon) poke!.cooldown = Math.max(0, poke!.cooldown - DELTA_TIME);
			this.passSwitchTime();
		}
	}

	/** Has the AI judge the matchup as it now is, for each side it plays. */
	private evaluate() {
		for (const coach of this.match?.coaches ?? []) coach?.evaluate();
	}

	/** Whether one plays (or the AI does, as in a battle one plays) or it is only worked out: PvPoke's AI makes a difference in one case. */
	getMode(): 'simulate' | 'emulate' {
		return this.match ? 'emulate' : 'simulate';
	}

	getTurns(): number {
		return this.turns;
	}

	getQueuedActions(): ReadonlyArray<BattleAction> {
		return this.queuedActions;
	}

	/** What has been begun and has not come to anything yet, in this turn or a later one. */
	getPendingActions(): ReadonlyArray<BattleAction> {
		return [...this.turnActions.slice(this.actionIndex), ...this.queuedActions];
	}

	/** Places a Pokémon in slot 0 or 1 and puts it back to its pre-battle state. */
	setNewPokemon(poke: SimPokemon, index: Side) {
		this.setTeam([poke], index);
	}

	/** The same with a team, for a `duel`: the first one starts. */
	setTeam(team: ReadonlyArray<SimPokemon>, index: Side) {
		for (const poke of team) {
			poke.setBattle(this);
			poke.reset();
			poke.index = index;
		}
		this.teams[index] = team;
		this.slots[index] = 0;
		this.pokemon[index] = team[0];
	}
	/** Detaches both Pokémon so later battles don't inherit this one's opponents. */
	clearPokemon() {
		this.pokemon = [null, null];
		this.teams = [[], []];
	}

	/** Runs the battle to a faint (or the time limit). Read the outcome off each Pokémon's HP / `getBattleRating()`. */
	simulate() {
		const [first, second] = this.pokemon as [SimPokemon, SimPokemon];
		this.start(first, second);

		let continueBattle = true;
		while (continueBattle) {
			this.step(first, second);
			continueBattle = first.hp > 0 && second.hp > 0;
			if (this.time > MAX_BATTLE_TIME) continueBattle = false;
		}
	}

	/** The same battle as `simulate`, move by move. */
	record(toss?: () => Side): BattleLog {
		const log: BattleLog = { start: [] as unknown as BattleLog['start'], entries: [], turns: 0 };
		this.log = log;
		this.toss = toss;
		try {
			this.simulate();
		} finally {
			this.log = undefined;
			this.toss = undefined;
		}
		log.turns = this.lastProcessedTurn;
		return log;
	}

	/**
	 * A battle against the AI, for someone to play, between Pokémon or between teams. It stands still before each turn and before the
	 * turn ends, for whoever runs it to keep the time: what is done in a turn is decided as it begins, except for a Charged Move or a switch,
	 * which can be called for as long as it lasts, also instead of a Fast Move that began in it, and everything comes of it as it ends.
	 * It also does wherever the game asks something: whether they use a shield (the answer to `shield`), and who comes in for a
	 * Pokémon that fainted (its place in the team, the answer to `replace`). Charged Moves are always fully charged. What happens is
	 * written to `log`.
	 */
	*duel(match: Match, log: BattleLog): Generator<DuelStep, void, number | boolean | undefined> {
		// always the two on the field: it changes with them
		const both = this.pokemon as [SimPokemon, SimPokemon];
		const { player, coaches } = match;
		this.match = match;
		this.toss = () => (match.random() < 0.5 ? 0 : 1);
		this.log = log;
		this.start(...both);
		for (const poke of this.teams.flat()) poke.shieldsUsed = 0;

		while (this.time <= MAX_DUEL_TIME) {
			yield { kind: 'turn' };
			// twice, as there: when the two come out, and as the battle begins. What it settled on the first time still counts the next time it judges
			if (this.turns === 1) for (let i = 0; i < 2; i++) this.evaluate();
			this.beginTurn(...both);
			if (player) {
				yield { kind: 'end' };
				this.callLate(player, both);
			}
			while (this.actionIndex < this.turnActions.length) {
				const action = this.turnActions[this.actionIndex];
				// a scripted move (Gulp Missile) is neither charged nor shielded
				if (action.type === 'charged' && typeof action.value === 'number' && this.canTake(action, both)) {
					const target = action.actor === 0 ? 1 : 0;
					if (target !== player?.side) this.shielding = Boolean(coaches[target]?.shields());
					else if (both[target].shields > 0) {
						const move = both[action.actor].chargedMoves[action.value];
						this.shielding = Boolean(yield { kind: 'shield', move });
					}
				}
				this.takeAction(both);
			}
			this.endTurn(...both);
			log.turns = this.lastProcessedTurn;

			const fainted = ([0, 1] as const).filter((side) => both[side].hp <= 0);
			if (fainted.some((side) => this.getReserves(side).length === 0)) return;
			// the turn after a Charged Move comes first: whoever is still there can switch in it
			if (fainted.length === 0 || this.thrownLast) continue;

			for (const poke of both) poke.cooldown = 0;
			// when both have fainted, neither knows who the other one sends in
			const next = fainted.map((side) => coaches[side]?.next());
			let wait = Math.max(0, ...fainted.map((side) => coaches[side]?.pickTime() ?? 0));
			for (const [i, side] of fainted.entries()) {
				// with one left there is nothing to pick
				if (side !== player?.side || this.getReserves(side).length === 1) continue;
				next[i] = Number(yield { kind: 'replace' });
				wait = Math.max(wait, player.picked?.() ?? 0);
			}
			// whoever comes is only seen on the next tick
			wait = Math.floor(wait / DELTA_TIME) * DELTA_TIME;
			this.standStill(wait);

			// they come in in a turn of their own, in which nobody else does anything
			this.passSwitchTime();
			fainted.forEach((side, i) => {
				const reserves = this.getReserves(side);
				const slot = next[i];
				this.bringIn(side, slot !== undefined && reserves.includes(slot) ? slot : reserves[0], wait);
			});
			this.previousTurnActions = [];
			this.time += DELTA_TIME;
			this.lastProcessedTurn = this.turns++;
			log.turns = this.lastProcessedTurn;
		}
	}
	/**
	 * The player's Charged Move or switch, when it was called during the turn that ends: only if they were free to act in it. A Fast Move that
	 * began in this very turn gives way to it: with a finger that stays on the field, one begins in the instant the last one lands.
	 */
	private callLate(player: Duelist, both: readonly [SimPokemon, SimPokemon]) {
		const poke = both[player.side];
		const begun = this.getPendingActions().find((a) => a.actor === player.side);
		const free = begun ? begun.type === 'fast' && begun.turn === this.turns : poke.cooldown === 0;
		// in the turn after a Charged Move nobody acts, and whoever switches in it has done so as it began
		if (!free || this.previousTurnActions.some((a) => a.type === 'charged')) return;
		const next = this.switchOf(player);
		const slot = next === undefined ? player.call?.() : undefined;
		if (next === undefined && slot === undefined) return;
		this.turnActions = this.turnActions.filter((a) => a !== begun);
		this.queuedActions = this.queuedActions.filter((a) => a !== begun);
		if (slot !== undefined) {
			poke.cooldown = DELTA_TIME;
			this.turnActions.push(this.chargedAction(poke, both[player.side === 0 ? 1 : 0], slot));
		} else {
			poke.cooldown = 0;
			this.turnActions.push(createAction('switch', player.side, this.turns, next!, poke.priority + SWITCH_PRIORITY));
		}
		this.sortTurnActions();
	}

	/** Puts both Pokémon as they are when the battle begins, their moves figured against each other, without fighting it. */
	prepare() {
		const both = this.pokemon as [SimPokemon, SimPokemon];
		this.start(...both);
		// again, now that both have their starting form: the first one was figured against the second as it was before
		for (const poke of both) poke.resetMoves();
	}

	private start(first: SimPokemon, second: SimPokemon) {
		// one after the other, as there: the second one figures its moves against the first as it begins the battle
		for (const poke of [first, second, ...this.teams.flatMap((team) => team.slice(1))]) {
			poke.reset();
			// Species that change form as the battle begins (Minior Core -> Meteor)
			if (poke.formChange?.trigger === 'battle_start') poke.changeForm(poke.formChange.alternativeFormId!);
		}

		this.figurePriority(first, second);

		this.previousTurnActions = [];
		this.time = 0;
		this.turns = 1;
		this.lastProcessedTurn = 0;
		this.queuedActions = [];
		this.turnActions = [];
		this.switchWaits = [0, 0];

		if (this.log) this.log.start = this.sideStates();
	}

	/** Charged Move priority only matters when Attack differs (or Cramorant mirrors itself). */
	private figurePriority(first: SimPokemon, second: SimPokemon) {
		this.usePriority =
			first.stats.atk !== second.stats.atk || (first.speciesId === 'cramorant' && second.speciesId === 'cramorant');
	}

	private sideStates(): [SideState, SideState] {
		const stateOf = (side: Side): SideState => {
			const poke = this.pokemon[side]!;
			return {
				slot: this.slots[side],
				hp: poke.hp,
				energy: poke.energy,
				shields: poke.shields,
				buffs: [poke.statBuffs[0], poke.statBuffs[1]],
				formId: poke.activeFormId,
				team: this.teams[side].map((p) => p.hp),
			};
		};
		return [stateOf(0), stateOf(1)];
	}

	/**
	 * Puts another Pokémon of a team on the field: for one that its trainer takes back, or for one that has fainted, whose trainer took so
	 * long to pick it.
	 */
	private bringIn(side: Side, slot: number, wait = 0) {
		const [last, other] = [this.getActive(side), this.getActive(side === 0 ? 1 : 0)];
		const fainted = last.hp <= 0;
		if (fainted) {
			other.cooldown = 500;
		} else {
			this.switchWaits[side] = SWITCH_TIME;
			last.switchOut();
		}
		const poke = this.teams[side][slot];
		this.pokemon[side] = poke;
		this.slots[side] = slot;
		poke.switchIn(last.shields);
		// the other one's moves do something else to this one
		other.resetMoves();
		this.figurePriority(this.pokemon[0]!, this.pokemon[1]!);
		this.log?.entries.push({
			category: 'switch',
			turn: fainted ? this.turns - 1 : this.turns,
			actor: side,
			slot,
			fainted,
			after: this.sideStates(),
			counts: wait,
		});
		this.evaluate();
	}

	/** Who the player switches to this turn: they need someone to send in, and time to have passed since the last switch. */
	private switchOf({ side, swap }: Duelist): number | undefined {
		if (this.teams[side].length < 2) return undefined;
		if (this.getActive(side).hp > 0 && this.getSwitchWait(side) > 0) return undefined;
		const slot = swap?.();
		return slot !== undefined && this.getReserves(side).includes(slot) ? slot : undefined;
	}
	private step(first: SimPokemon, second: SimPokemon) {
		const both: [SimPokemon, SimPokemon] = [first, second];
		this.beginTurn(first, second);
		while (this.actionIndex < this.turnActions.length) this.takeAction(both);
		this.endTurn(first, second);
	}

	/** Both decide what to do, and what is due this turn is put in order. */
	private beginTurn(first: SimPokemon, second: SimPokemon) {
		const both = [first, second];

		this.roundChargedMoveUsed = 0;
		this.roundShieldUsed = false;
		this.roundFormAnimation = false;
		this.thrownLast = false;

		if (this.turns > this.lastProcessedTurn) this.turnActions = [];

		for (const poke of both) {
			poke.cooldown = Math.max(0, poke.cooldown - DELTA_TIME);
			poke.chargedMovesOnly = false;
			if (this.turns > this.lastProcessedTurn) poke.hasActed = false;
		}
		this.passSwitchTime();

		let chargedMoveLastTurn = this.previousTurnActions.find((a) => a.type === 'charged');
		const cooldownsToSet = [first.cooldown, second.cooldown];

		if (this.turns > this.lastProcessedTurn) {
			for (let i = 0; i < 2; i++) {
				const poke = both[i];
				const opponent = both[1 - i];
				const action = this.getTurnAction(poke, opponent);
				if (!action) continue;

				// Only 0-turn switches are allowed after a Charged Attack sequence
				if (chargedMoveLastTurn && action.type !== 'switch') continue;

				// a switch is still possible once one of them has fainted, a move is not
				if (action.type === 'switch' || (poke.hp > 0 && opponent.hp > 0)) {
					let valid = true;

					if (action.type === 'fast') {
						if (poke.chargedMovesOnly) valid = false;
						if (valid) cooldownsToSet[i] += poke.fastMove.cooldown;
					}
					if (action.type === 'charged' && valid) cooldownsToSet[i] += 500;
					if (valid) this.queuedActions.push(action);
				}
			}
		}

		// Cooldowns are set after decision-making, because decisions read them.
		first.cooldown = cooldownsToSet[0];
		second.cooldown = cooldownsToSet[1];

		chargedMoveLastTurn = this.previousTurnActions.find((a) => a.type === 'charged');

		// Take the queued actions that are due this turn
		for (let i = 0; i < this.queuedActions.length; i++) {
			const action = this.queuedActions[i];
			let valid = false;

			if (action.type === 'switch') {
				valid = true;
				action.settings.priority += chargedMoveLastTurn ? FREE_SWITCH_PRIORITY : SWITCH_PRIORITY;
			} else if (action.type === 'fast' || action.type === 'charged') {
				const timeSinceActivated = (this.turns - action.turn) * 500;
				const requiredTimeToPass = action.type === 'fast' ? both[action.actor].fastMove.cooldown - 500 : 0;

				if (
					timeSinceActivated >= requiredTimeToPass ||
					(action.type === 'fast' && chargedMoveLastTurn && action.turn < this.turns)
				) {
					valid = true;
				}
			}

			if (valid) {
				this.turnActions.push(action);
				this.queuedActions.splice(i, 1);
				i--;
			}
		}

		this.sortTurnActions();
		this.actionIndex = 0;
	}

	/** Whether Charged Moves of the same turn come one after the other, rather than both at once. */
	private get oneByOne() {
		return this.usePriority || this.toss !== undefined;
	}

	/** Highest priority first (Array.sort is stable, matching upstream). */
	private sortTurnActions() {
		if (this.toss && !this.usePriority) {
			const [one, other] = this.turnActions.filter((a) => a.type === 'charged');
			if (other && one.settings.priority === other.settings.priority) {
				(one.actor === this.toss() ? one : other).settings.priority++;
			}
		}
		this.turnActions.sort((a, b) => b.settings.priority - a.settings.priority);
	}

	/** Whether the action whose turn it is can still happen: its user, or its target, may have fainted since. */
	private canTake(action: BattleAction, both: [SimPokemon, SimPokemon]): boolean {
		const poke = both[action.actor];
		const opponent = both[1 - action.actor];

		switch (action.type) {
			case 'fast':
				return opponent.hp >= 1 && !(poke.hp < 1 && poke.faintSource === 'charged');

			case 'charged': {
				const move = this.resolveChargedMove(poke, action);
				if (!move || poke.energy < move.energy) return false;
				// Knocked out by a priority move
				return !(this.oneByOne && poke.hp <= 0 && poke.faintSource === 'charged' && !hasMoveTag(move, 'ignoresFaint'));
			}

			case 'switch':
				return poke.hp < 1 || (poke.cooldown === 0 && this.getSwitchWait(action.actor as Side) === 0);

			default:
				return true;
		}
	}

	private takeAction(both: [SimPokemon, SimPokemon]) {
		const action = this.turnActions[this.actionIndex++];
		action.valid = this.canTake(action, both);
		this.thrownLast = action.type === 'charged' && action.valid;
		this.processAction(action, both[action.actor], both[1 - action.actor]);
	}

	private endTurn(first: SimPokemon, second: SimPokemon) {
		this.previousTurnActions = this.turnActions;
		this.turnActions = [];

		if (this.roundChargedMoveUsed === 0) {
			this.time += DELTA_TIME;
		} else if (this.roundShieldUsed) {
			this.time += CHARGED_MINIGAME_TIME * (this.roundChargedMoveUsed - 1);
		} else {
			this.time += CHARGED_MINIGAME_TIME;
		}

		this.lastProcessedTurn = this.turns;
		this.turns++;

		// A charged sequence (or a form-change animation) leaves both Pokémon on a 500ms cooldown
		if (this.roundChargedMoveUsed || this.roundFormAnimation) {
			first.cooldown = 500;
			second.cooldown = 500;
		}
	}

	private resolveChargedMove(poke: SimPokemon, action: BattleAction): SimMove | undefined {
		return typeof action.value === 'number' ? poke.chargedMoves[action.value] : poke.getExtraChargedMove(action.value);
	}

	/** What a Pokémon does this turn: the AI's Charged Move, otherwise a Fast Move. In a `duel` it can also be a switch. */
	private getTurnAction(poke: SimPokemon, opponent: SimPokemon): BattleAction | null {
		if (poke.cooldown !== 0 || poke.hasActed) return null;

		poke.hasActed = true;

		const { player, coaches } = this.match ?? {};
		let decision: BattleAction | undefined;
		if (player?.side === poke.index) {
			const slot = this.switchOf(player);
			if (slot !== undefined) return createAction('switch', poke.index, this.turns, slot, poke.priority);
			// nobody acts in the turn after a Charged Move: what they want is still there in the next one
			if (this.previousTurnActions.some((a) => a.type === 'charged')) return null;
			const wanted = player.act();
			if (wanted === undefined) return null;
			if (wanted !== 'fast') return this.chargedAction(poke, opponent, wanted);
		} else if (coaches) {
			if (poke.hp <= 0) return null;
			decision = coaches[poke.index as Side]?.act();
		} else {
			decision = decideAction(this, poke, opponent);
		}
		if (decision?.type === 'charged') return this.chargedAction(poke, opponent, decision.value, decision);
		return decision ?? createAction('fast', poke.index, this.turns, 0, poke.priority);
	}

	/** A Charged Move comes before any Fast Move of its turn, and the one with the higher Attack before the other's. */
	private chargedAction(
		poke: SimPokemon,
		opponent: SimPokemon,
		value: BattleAction['value'],
		action = createAction('charged', poke.index, this.turns, value, poke.priority)
	): BattleAction {
		action.settings.priority += poke.stats.atk > opponent.stats.atk ? 11 : 10;
		return action;
	}

	private processAction(action: BattleAction, poke: SimPokemon, opponent: SimPokemon) {
		if (!action.valid || action.processed) return;
		action.processed = true;

		switch (action.type) {
			case 'fast':
				this.landMove(action, poke, opponent, poke.fastMove);
				break;

			case 'charged': {
				const move = this.resolveChargedMove(poke, action);
				if (move && poke.energy >= move.energy) {
					if (this.match) this.throwMove(action, poke, opponent, move);
					else this.landMove(action, poke, opponent, move);
					this.roundChargedMoveUsed++;
				}
				break;
			}

			case 'switch':
				this.bringIn(action.actor as Side, Number(action.value));
				break;

			default:
				break;
		}
	}

	/** A Charged Move of a `duel`: the battle stands still for it. The AI judges what comes of it as it hits, not once all of that is over. */
	private throwMove(action: BattleAction, poke: SimPokemon, opponent: SimPokemon, move: SimMove) {
		const time = sceneTime(hasMoveTag(move, 'instant'));
		// when it is the last thing in this turn, whatever Fast Move is on no longer holds anyone up: the AI may judge the matchup meanwhile
		if (this.actionIndex >= this.turnActions.length) for (const both of [poke, opponent]) both.cooldown = DELTA_TIME;
		this.standStill(time - AFTERMATH_TIME);
		this.landMove(action, poke, opponent, move);
		if (opponent.hp > 0) this.evaluate();
		// what else there is in this turn only comes on the tick after it
		const rest = this.actionIndex < this.turnActions.length ? DELTA_TIME : 0;
		const entry = this.log?.entries.at(-1);
		if (entry) entry.counts = time + rest;
		this.standStill(AFTERMATH_TIME + rest);
	}

	/** Uses a move and, when the battle is being recorded, notes what it did. */
	private landMove(action: BattleAction, attacker: SimPokemon, defender: SimPokemon, move: SimMove) {
		const { log } = this;
		if (!log) {
			this.useMove(attacker, defender, move);
			return;
		}

		const { hp, shields } = defender;
		this.useMove(attacker, defender, move);
		log.entries.push({
			startTurn: action.turn,
			turn: this.turns,
			actor: action.actor as 0 | 1,
			moveId: move.moveId,
			category: move.category,
			type: move.type,
			damage: hp - defender.hp,
			shielded: defender.shields < shields,
			after: this.sideStates(),
		});
	}

	/** Applies a move: damage (through a shield, if the defender uses one), energy, stat changes and form changes. */
	private useMove(attacker: SimPokemon, defender: SimPokemon, move: SimMove) {
		let defenderUsedShield = false;

		// Pre-attack form change (Aegislash Shield -> Blade when it attacks)
		if (
			attacker.formChange &&
			attacker.formChange.trigger === 'activate_charged' &&
			attacker.activeFormId !== attacker.formChange.alternativeFormId &&
			move.category === 'charged' &&
			(attacker.formChange.moveId === 'ANY' || attacker.formChange.moveId === move.moveId)
		) {
			attacker.changeForm(attacker.formChange.alternativeFormId!);
		}

		let damage = calculateDamage(attacker, defender, move);
		move.damage = damage;

		if (move.category === 'charged') {
			attacker.energy -= move.energy;

			const chargedMoveTime = sceneTime(hasMoveTag(move, 'instant'));

			if (this.oneByOne && this.roundChargedMoveUsed > 0 && !this.roundShieldUsed) {
				this.time += chargedMoveTime;
			}

			const canShield = defender.shields > 0 && !hasMoveTag(move, 'instant');

			if (canShield) {
				let useShield = true;
				const shieldDecision = wouldShield(this, attacker, defender, move);

				// Don't shield early Power-Up Punches, Acid Sprays or similar
				if (move.buffs && move.selfBuffing) {
					if (
						(move.buffTarget === 'self' && move.buffs[0] > 0) ||
						(move.buffTarget === 'opponent' && move.buffs[1] < 0)
					) {
						useShield = shieldDecision.value;
					}

					// Moves with multiple targets
					if (
						move.buffTarget === 'both' &&
						((move.buffsSelf && move.buffsSelf[0] > 0) || (move.buffsOpponent && move.buffsOpponent[1] < 0))
					) {
						useShield = shieldDecision.value;
					}
				}

				// Don't shield early moves if the user has a defense-debuffing move
				if (defender.bestChargedMove?.selfDefenseDebuffing) {
					if (attacker.shields > 0) {
						useShield = shieldDecision.value;
					} else if (attacker.bestChargedMove) {
						// With no attacker shields: shield this if the defender's next move KOs the attacker
						const fastToNextCharged = Math.ceil(
							(defender.bestChargedMove.energy - defender.energy) / defender.fastMove.energyGain
						);
						const turnsToNextCharged = fastToNextCharged * defender.fastMove.turns;
						const cycleDamage = fastToNextCharged * defender.fastMove.damage + defender.bestChargedMove.damage;

						let attackerTurnsToNextCharged =
							Math.ceil((attacker.activeChargedMoves[0].energy - attacker.energy) / attacker.fastMove.energyGain) *
							attacker.fastMove.turns;

						if (attacker.stats.atk > defender.stats.atk) attackerTurnsToNextCharged--;

						if (turnsToNextCharged >= attackerTurnsToNextCharged && attacker.hp <= cycleDamage) {
							useShield = shieldDecision.value;
						}
					}
				}

				// Save shields in Aegislash Shield form to protect Blade form
				if (defender.activeFormId === 'aegislash_shield' && damage * 2 < defender.hp) {
					useShield = shieldDecision.value;
				}

				// Save shields in Cramorant's gulping/gorging form to trigger Gulp Missile earlier against weak moves
				if (
					(defender.activeFormId === 'cramorant_gulping' || defender.activeFormId === 'cramorant_gorging') &&
					damage * 2.2 < defender.hp
				) {
					useShield = shieldDecision.value;
				}

				// Don't shield early Cramorant Dives or Surfs
				if (attacker.speciesId === 'cramorant' && damage / defender.hp < 0.33) {
					useShield = shieldDecision.value;
				}

				// in a duel that has been decided before
				if (this.match) useShield = this.shielding;

				if (useShield) {
					damage = 1;
					defender.shields--;
					// not in the battles the AI only thinks through, on the same Pokémon
					if (this.match) defender.shieldsUsed++;
					this.roundShieldUsed = true;
					defenderUsedShield = true;

					if (
						defender.formChange &&
						defender.formChange.trigger === 'activate_shield' &&
						defender.activeFormId !== defender.formChange.alternativeFormId
					) {
						defender.changeForm(defender.formChange.alternativeFormId!);
					}

					if (this.roundChargedMoveUsed === 0) this.time += CHARGED_MINIGAME_TIME;
				}
			}

			// Mimikyu's Disguise works like a free shield
			if (
				defender.formChange &&
				defender.formChange.trigger === 'charged_move_damage' &&
				defender.formChange.effect === 'protect' &&
				!defenderUsedShield &&
				!hasMoveTag(move, 'instant')
			) {
				damage = 1;
				this.roundShieldUsed = true;

				if (this.roundChargedMoveUsed === 0) this.time += CHARGED_MINIGAME_TIME;
			}
		} else if (move.category === 'fast') {
			let energyGain = attacker.fastMove.energyGain;

			// Hard-coded for Aegislash's custom moves
			if (attacker.activeFormId === 'aegislash_shield') energyGain = 6;

			attacker.energy = Math.min(attacker.energy + energyGain, 100);
		}

		if (attacker.activeFormId === 'aegislash_shield' && move.energyGain > 0) damage = 1;

		defender.hp = Math.max(0, defender.hp - damage);

		this.applyMoveBuffs(attacker, defender, move);

		// Post-attack form changes
		const formChange = attacker.formChange;
		if (
			formChange &&
			formChange.trigger === 'charged_move' &&
			move.category === 'charged' &&
			(formChange.moveId === 'ANY' || formChange.moveId === move.moveId || formChange.moveIDs?.includes(move.moveId))
		) {
			let newFormId = formChange.alternativeFormId!;

			if (newFormId === 'variable' && attacker.speciesId === 'cramorant') {
				newFormId = attacker.hp / attacker.stats.hp > 0.5 ? 'cramorant_gulping' : 'cramorant_gorging';
			}

			if (attacker.activeFormId !== newFormId) attacker.changeForm(newFormId);
		}

		// Cramorant's Gulp Missile fires back the moment it's hit by a Charged Move it didn't shield
		if (
			(defender.activeFormId === 'cramorant_gulping' || defender.activeFormId === 'cramorant_gorging') &&
			move.category === 'charged' &&
			!defenderUsedShield &&
			!hasMoveTag(move, 'instant')
		) {
			const gulp = defender.activeFormId === 'cramorant_gulping' ? 'GULP_MISSILE_ARROKUDA' : 'GULP_MISSILE_PIKACHU';
			this.turnActions.splice(
				this.actionIndex,
				0,
				createAction('charged', defender.index, this.turns, gulp, defender.priority)
			);
		}

		// Post-attack form change for the defender (Mimikyu's Disguise breaking)
		if (
			defender.formChange &&
			defender.formChange.trigger === 'charged_move_damage' &&
			defender.activeFormId !== defender.formChange.alternativeFormId &&
			move.category === 'charged' &&
			!defenderUsedShield &&
			!hasMoveTag(move, 'instant')
		) {
			defender.changeForm(defender.formChange.alternativeFormId!);
		}

		// HP-based form change for the defender (Minior Meteor breaking into Core below half HP)
		const hpChange = defender.formChange;
		if (hpChange && hpChange.trigger === 'hp' && hpChange.amount) {
			if (defender.hp / defender.stats.hp < hpChange.amount && defender.hp > 0) {
				defender.changeForm(hpChange.alternativeFormId!);
				this.roundFormAnimation = true;
				this.time += hpChange.animationTime ?? 0;
			}
		}

		if (defender.hp <= 0) {
			defender.faintSource = move.category;
			// whatever Fast Move is still on comes to nothing
			if (this.match) this.queuedActions = [];
		}
	}

	/**
	 * Stat changes from a move. Upstream rolls a random number, but in a
	 * simulation buffs are made deterministic: guaranteed moves always apply,
	 * chance moves apply each time their running "meter" crosses a whole
	 * number — so no randomness is needed (or wanted) here.
	 */
	private applyMoveBuffs(attacker: SimPokemon, defender: SimPokemon, move: SimMove) {
		if (!move.buffs) return;

		const chance = move.buffApplyChance ?? 0;
		let applies = chance === 1;

		if (chance < 1 && move.buffApplyMeter !== undefined) {
			const startApplyCount = Math.floor(move.buffApplyMeter);
			move.buffApplyMeter += chance;
			if (startApplyCount < Math.floor(move.buffApplyMeter)) applies = true;
			if (this.match) applies = this.match.random() < chance;
		}

		if (!applies) return;

		if (move.buffTarget === 'opponent' || move.buffTarget === 'both') {
			defender.applyStatBuffs(move.buffTarget === 'both' ? move.buffsOpponent! : move.buffs);
		}

		if (move.buffTarget === 'self' || move.buffTarget === 'both') {
			attacker.applyStatBuffs(move.buffTarget === 'both' ? move.buffsSelf! : move.buffs);
		}
	}
}
