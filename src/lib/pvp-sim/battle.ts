import { type ActionLogicBattle, decideAction, wouldShield } from './action-logic';
import { calculateDamage } from './damage';
import type { BattleLink, SimPokemon } from './pokemon';
import { type BattleAction, createAction, hasMoveTag, type SimMove } from './types';

const DELTA_TIME = 500;
const CHARGED_MINIGAME_TIME = 10000;
/** A battle that hasn't ended after this long (ms of simulated time) is called off. */
const MAX_BATTLE_TIME = 240000;
/** …and one that is played: what the game's own settings say (`COMBAT_SETTINGS`, December 2026), as for the switches. */
export const MAX_DUEL_TIME = 270000;
/** After a switch, how long it is until the next one (ms of turns: it stands still for a Charged Move). One forced by a faint doesn't count. */
export const SWITCH_TIME = 45000;
/** Switches come before anything else that happens in a turn. */
const SWITCH_PRIORITY = 1000;

type Side = 0 | 1;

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
	/** The Charged Move they have called during a turn they had begun doing nothing in, if any. */
	call?: () => number | undefined;
	/** The teammate they switch to now that they can, by its place in the team, if any. */
	swap?: () => number | undefined;
}

/** Who sends in the Pokémon of a team the AI plays; the moves they use are up to `action-logic.ts`. */
export interface Coach {
	/** The teammate to switch to now that it is possible, if any. */
	swap: () => number | undefined;
	/** Who comes in for the one that fainted. */
	next: () => number;
}

export interface Match {
	/** Without one, the AI plays both sides. */
	player?: Duelist;
	/** One for each team of more than one Pokémon that isn't the player's. */
	coaches?: readonly [Coach | undefined, Coach | undefined];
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
 * PvPoke's `Battle`, simulate-mode only: a deterministic, turn-by-turn 1v1
 * between two Pokémon, each driven by the decision AI in `action-logic.ts`.
 * No emulator, no players, no timeline — just the mechanics that decide who
 * wins and by how much.
 *
 * `duel` is not PvPoke's: the same battle for someone to play, and between teams.
 * Its switches follow the game's battle system of June 2026.
 */
export class SimBattle implements BattleLink, ActionLogicBattle {
	/** The two on the field. */
	private pokemon: [SimPokemon | null, SimPokemon | null] = [null, null];
	/** Everyone on each side, the one that starts first, and the place of the one on the field. */
	private teams: [ReadonlyArray<SimPokemon>, ReadonlyArray<SimPokemon>] = [[], []];
	private slots: [number, number] = [0, 0];
	/** The battle time from which each side can switch (again). */
	private switchFrom: [number, number] = [0, 0];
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
	/** Set only in a `duel`: who plays, and whether they shield the move coming at them. */
	private match: Match | undefined;
	private playerShields = false;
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

	/** The places in its team of the Pokémon a side can still send in. */
	getReserves(side: Side): Array<number> {
		const reserves: Array<number> = [];
		this.teams[side].forEach((poke, slot) => {
			if (slot !== this.slots[side] && poke.hp > 0) reserves.push(slot);
		});
		return reserves;
	}

	/** How long it is until a side can switch, in milliseconds of turns. */
	getSwitchWait(side: Side): number {
		return Math.max(0, this.switchFrom[side] - this.turns) * DELTA_TIME;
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
	 * turn ends, for whoever runs it to keep the time: what is done in a turn is decided as it begins, except for a Charged Move,
	 * which can be called for as long as it lasts, and everything comes of it as it ends. It also does wherever the game asks something: whether they use a shield (the answer to `shield`),
	 * and who comes in for a Pokémon that fainted (its place in the team, the answer to `replace`). Charged Moves are always fully
	 * charged. What happens is written to `log`.
	 */
	*duel(match: Match, log: BattleLog): Generator<DuelStep, void, number | boolean | undefined> {
		// always the two on the field: it changes with them
		const both = this.pokemon as [SimPokemon, SimPokemon];
		const { player, coaches } = match;
		this.match = match;
		this.toss = () => (match.random() < 0.5 ? 0 : 1);
		this.log = log;
		this.start(...both);

		while (this.time <= MAX_DUEL_TIME) {
			yield { kind: 'turn' };
			this.beginTurn(...both);
			if (player) {
				yield { kind: 'end' };
				this.callCharged(player, both);
			}
			while (this.actionIndex < this.turnActions.length) {
				const action = this.turnActions[this.actionIndex];
				// a scripted move (Gulp Missile) is neither charged nor shielded
				if (
					player &&
					action.type === 'charged' &&
					action.actor !== player.side &&
					typeof action.value === 'number' &&
					both[player.side].shields > 0 &&
					this.canTake(action, both)
				) {
					const move = both[action.actor].chargedMoves[action.value];
					this.playerShields = Boolean(yield { kind: 'shield', move });
				}
				this.takeAction(both);
			}
			this.endTurn(...both);
			log.turns = this.lastProcessedTurn;

			const fainted = ([0, 1] as const).filter((side) => both[side].hp <= 0);
			if (fainted.some((side) => this.getReserves(side).length === 0)) return;
			// when both have fainted, neither knows who the other one sends in
			const next = fainted.map((side) => (side === player?.side ? undefined : coaches?.[side]?.next()));
			for (const [i, side] of fainted.entries()) {
				// with one left there is nothing to pick
				if (side === player?.side && this.getReserves(side).length > 1) next[i] = Number(yield { kind: 'replace' });
			}
			fainted.forEach((side, i) => {
				const reserves = this.getReserves(side);
				const slot = next[i];
				this.bringIn(side, slot !== undefined && reserves.includes(slot) ? slot : reserves[0], true);
			});
		}
	}
	/** The player's Charged Move, when it was called during the turn that ends: only if they were free to act in it. */
	private callCharged(player: Duelist, both: readonly [SimPokemon, SimPokemon]) {
		const poke = both[player.side];
		if (
			poke.cooldown > 0 ||
			this.previousTurnActions.some((a) => a.type === 'charged') ||
			this.getPendingActions().some((a) => a.actor === player.side)
		)
			return;
		const slot = player.call?.();
		if (slot === undefined) return;
		this.turnActions.push(this.chargedAction(poke, both[player.side === 0 ? 1 : 0], slot));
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
		first.reset();
		second.reset();
		for (const team of this.teams) for (let slot = 1; slot < team.length; slot++) team[slot].reset();

		// Species that change form as the battle begins (Minior Core -> Meteor)
		for (const team of this.teams) {
			for (const poke of team) {
				if (poke.formChange?.trigger === 'battle_start') poke.changeForm(poke.formChange.alternativeFormId!);
			}
		}

		this.figurePriority(first, second);

		this.previousTurnActions = [];
		this.time = 0;
		this.turns = 1;
		this.lastProcessedTurn = 0;
		this.queuedActions = [];
		this.turnActions = [];
		this.switchFrom = [0, 0];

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

	/** Puts another Pokémon of a team on the field. What the one it comes in for had begun is over. */
	private bringIn(side: Side, slot: number, fainted: boolean) {
		const poke = this.teams[side][slot];
		const { shields } = this.pokemon[side]!;
		this.pokemon[side] = poke;
		this.slots[side] = slot;
		poke.switchIn(shields);
		// the other one's moves do something else to this one
		this.getActive(side === 0 ? 1 : 0).resetMoves();
		this.figurePriority(this.pokemon[0]!, this.pokemon[1]!);
		this.queuedActions = this.queuedActions.filter((action) => action.actor !== side);
		this.log?.entries.push({
			category: 'switch',
			turn: fainted ? this.lastProcessedTurn : this.turns,
			actor: side,
			slot,
			fainted,
			after: this.sideStates(),
		});
	}

	/** Who a side switches to this turn: it needs someone to send in, and time to have passed since the last switch. */
	private switchOf(side: Side): number | undefined {
		const { match } = this;
		if (!match || this.teams[side].length < 2 || this.getSwitchWait(side) > 0) return undefined;
		const slot = match.player?.side === side ? match.player.swap?.() : match.coaches?.[side]?.swap();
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

		if (this.turns > this.lastProcessedTurn) this.turnActions = [];

		for (const poke of both) {
			poke.cooldown = Math.max(0, poke.cooldown - DELTA_TIME);
			poke.chargedMovesOnly = false;
			if (this.turns > this.lastProcessedTurn) poke.hasActed = false;
		}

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

				if (poke.hp > 0 && opponent.hp > 0) {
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
				// …but a Fast Move that was only waiting for a Charged Move to be over still lands before its user leaves
				for (const own of this.turnActions) {
					if (own.actor === action.actor) own.settings.priority = SWITCH_PRIORITY + 1;
				}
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
				return poke.hp > 0;

			default:
				return true;
		}
	}

	private takeAction(both: [SimPokemon, SimPokemon]) {
		const action = this.turnActions[this.actionIndex++];
		action.valid = this.canTake(action, both);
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

	/** What a Pokémon does this turn: the AI's Charged Move, otherwise a Fast Move. */
	private getTurnAction(poke: SimPokemon, opponent: SimPokemon): BattleAction | null {
		if (poke.cooldown !== 0 || poke.hasActed) return null;

		poke.hasActed = true;

		const { match } = this;
		const switchTo = match && this.switchOf(poke.index as Side);
		if (switchTo !== undefined) return createAction('switch', poke.index, this.turns, switchTo, SWITCH_PRIORITY);

		let decision: BattleAction | undefined;
		if (match?.player?.side === poke.index) {
			// nobody acts in the turn after a Charged Move: what they want is still there in the next one
			if (this.previousTurnActions.some((a) => a.type === 'charged')) return null;
			const wanted = match.player.act();
			if (wanted === undefined) return null;
			if (wanted !== 'fast') return this.chargedAction(poke, opponent, wanted);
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
					this.landMove(action, poke, opponent, move);
					this.roundChargedMoveUsed++;
				}
				break;
			}

			case 'switch': {
				const side = action.actor as Side;
				this.bringIn(side, Number(action.value), false);
				this.switchFrom[side] = this.turns + SWITCH_TIME / DELTA_TIME;
				break;
			}

			default:
				break;
		}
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

	/**
	 * Whether the AI shields a Charged Move of the player's. Unlike a simulated side, it doesn't know which one is coming, only
	 * which ones there is energy for: when just some of those are worth a shield it has to guess, and can be baited.
	 */
	private guessesShield(attacker: SimPokemon, defender: SimPokemon, thrown: SimMove, random: () => number): boolean {
		// with teammates still to come, a shield is not for one that is about to faint and has nothing left to throw
		if (
			defender.hp < defender.stats.hp * 0.2 &&
			!defender.activeChargedMoves.some((move) => move.energy <= defender.energy) &&
			this.getReserves(defender.index as Side).length > 0
		)
			return false;
		// what the move cost has been paid by now
		const energy = attacker.energy + thrown.energy;
		const possible = attacker.activeChargedMoves.filter((move) => move.energy <= energy);
		const worth = possible.filter((move) => {
			const damage = calculateDamage(attacker, defender, move);
			return damage >= defender.hp * 0.5 || damage >= defender.stats.hp * 0.35;
		});
		return worth.length === possible.length || (worth.length > 0 && random() < 0.65);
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

			const chargedMoveTime = hasMoveTag(move, 'instant') ? 3000 : CHARGED_MINIGAME_TIME;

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

				if (this.match) {
					useShield =
						this.match.player?.side === defender.index
							? this.playerShields
							: this.guessesShield(attacker, defender, move, this.match.random);
				}

				if (useShield) {
					damage = 1;
					defender.shields--;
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

		if (defender.hp <= 0) defender.faintSource = move.category;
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
