import { type Shields, type TeamSlots, teamUp, type Winner, winnerOf } from '../battle-sim';
import {
	type BattleLog,
	type DuelStep,
	type MoveEntry,
	sceneTime,
	type SideState,
	type SimBattle,
} from '../pvp-sim/battle';
import { TrainingAI } from '../pvp-sim/training-ai';
import type { SimContext, SimMove } from '../pvp-sim/types';
import { changesOf } from './forms';
import {
	BEAT_MS,
	buildScript,
	CALL_MS,
	haltOf,
	MINIGAME_MS,
	onTick,
	sceneAt,
	SETTLE_MS,
	type StageHit,
	type StageScript,
	TURN_MS,
	turnStart,
	WARNING_MS,
} from './script';

/**
 * A battle someone plays: the first side is theirs, the second PvPoke's battle AI at its highest level (`training-ai.ts`). It is the same
 * turn-by-turn battle as a simulated one, run at the pace of the game: the clock lets the engine begin a turn when it begins and end it
 * when it ends, and what happens goes in the same log and script the stage shows any battle from. All of it is on the ticks of the battle,
 * whatever the player does between two of them.
 */

/** How long there is to pick the next Pokémon when one faints, as in the game (see script.ts). */
export const REPLACE_MS = 12000;
/** Once the player has decided on a shield the move comes, but not on the very tap. */
const ANSWERED_MS = 500;
/** A tap counts for the turn that begins next. */
const TAP_MEMORY = TURN_MS;

/** What the battle is waiting for from the player. */
export interface Ask {
	kind: 'shield' | 'replace';
	/** The Charged Move thrown at them. */
	move?: SimMove | undefined;
	start: number;
	/** When it is put to them. */
	open: number;
	/** When it is answered for them. */
	until: number;
}

const newLog = (): BattleLog => ({ start: [] as unknown as BattleLog['start'], entries: [], turns: 0 });

export class Duel {
	readonly log = newLog();
	script: StageScript;
	/** The clock, in milliseconds of the script. */
	ms = 0;
	ask: Ask | undefined;
	/** What they have decided on the shield they are asked about. */
	shielding: boolean | undefined;
	/** When they last answered what they are asked. */
	private decidedAt = 0;
	/** How long they took to pick who comes in, the last time they were asked. */
	private picked = 0;

	/** Once it is over; `null` is a draw. */
	winner: Winner | undefined;
	/** Fast Moves by themselves, as if a finger were always on the field. */
	auto = false;
	/** For the player to learn from: turns they could have attacked in and didn't. */
	idleTurns = 0;

	private readonly battle: SimBattle;
	private readonly steps: Generator<DuelStep, void, number | boolean | undefined>;
	private next: DuelStep | undefined;
	private readonly held: Record<number, number> = {};
	private wanted: number | undefined;
	/** The Charged Move they pressed last, and for whom; `taken` once the battle has it, and when it begins, once that is known. */
	private pressedMove:
		| { slot: number; at: number; by: number; taken?: boolean; begins?: number | undefined }
		| undefined;
	private wantedNext: number | undefined;
	private tappedAt = -Infinity;
	private holding = false;
	/** Whether they began the turn that is on doing nothing, though they could. */
	private idle = false;
	/** Their Fast Move that had only just begun when a Charged Move or a switch took its place: it is still seen to come to rest. */
	private gaveWay: StageHit | undefined;
	constructor(
		ctx: SimContext,
		slots: readonly [TeamSlots, TeamSlots],
		shields: Shields,
		random: () => number = Math.random
	) {
		const { battle } = teamUp(ctx, slots, shields);
		this.battle = battle;
		this.steps = battle.duel(
			{
				player: {
					side: 0,
					act: () => this.act(),
					call: () => this.call(),
					swap: () => this.swap(),
					picked: () => this.picked,
				},
				coaches: [undefined, new TrainingAI(1, battle, random)],
				random,
			},
			this.log
		);
		this.script = this.advance();
	}

	get over() {
		return this.next === undefined;
	}
	/** Nothing left to see. */
	get finished() {
		return this.over && this.ms >= this.script.duration;
	}
	/** The player's team as the battle stands: who is on the field, by their place in it, and who can still come in. */
	get slot() {
		return this.log.entries.at(-1)?.after[0].slot ?? 0;
	}
	get reserves() {
		return this.battle.getReserves(0);
	}
	/** How long it is until the player can switch, in milliseconds, once what is going on is over. */
	get switchWait() {
		return this.battle.getSwitchWait(0);
	}
	/** Whether someone can be called in: not while a Charged Move is being charged. */
	get canCall() {
		const scene = sceneAt(this.script, this.ms);
		return !this.ask && (!scene || this.ms >= scene.thrown);
	}
	/** Whether a Charged Move can be called: from when the buttons are there again after the last one. */
	get canThrow() {
		const scene = sceneAt(this.script, this.ms);
		return !this.ask && (!scene || this.ms >= scene.back - CALL_MS);
	}
	/** Whether what the player is asked can be answered: not while it is still appearing under a finger that was attacking. */
	get answerable() {
		return this.ask !== undefined && this.shielding === undefined && this.ms >= this.ask.open + SETTLE_MS;
	}
	/** Who the player has called, and is about to come in. */
	get called() {
		return this.wantedNext;
	}

	/** Whether the Charged Move they pressed is about to begin, and nothing can stop it. */
	private get coming() {
		const { taken = false, begins = Infinity } = this.pressedMove ?? {};
		return taken && this.ms < begins;
	}
	/** The Charged Move they pressed last, when, and whether it is still to begin. */
	get pressed() {
		if (!this.pressedMove) return undefined;
		const { slot, at } = this.pressedMove;
		return { slot, at, waiting: this.wanted === slot || this.coming };
	}

	/* ---- what the player does ---- */

	/** A finger down on the field: a Fast Move, and another one for as long as it stays there. */
	press() {
		if (this.ask) return;
		this.tappedAt = this.ms;
		this.holding = true;
	}
	release() {
		this.holding = false;
	}

	/**
	 * Calls a Charged Move, if the energy for it is there: it begins at the next tick, instead of a Fast Move that has only just begun, or a
	 * turn after the one that is on is over.
	 */
	throwMove(slot: number) {
		const mine = this.battle.getActive(0);
		const move = mine.chargedMoves[slot];
		if (!this.canThrow || this.next?.kind === 'replace' || !move || mine.energy < move.energy) return false;
		// pressed again while it waits, it is the same press
		if (this.coming) return true;
		if (this.wanted !== slot) this.pressedMove = { slot, at: this.ms, by: this.slot };
		this.wanted = slot;
		this.wantedNext = undefined;
		return true;
	}

	/**
	 * Sends in a teammate, by its place in the team: for the one that fainted, or at the next tick, instead of a Fast Move that has only just
	 * begun, or as soon as the one that is on is over.
	 */
	switchTo(slot: number) {
		if (this.ask && !this.answerable) return false;
		const replacing = this.next?.kind === 'replace';
		// a little early is fine: it happens as soon as it can
		if (!this.reserves.includes(slot) || (!replacing && (!this.canCall || this.switchWait > TURN_MS))) return false;
		this.wantedNext = slot;
		this.wanted = undefined;
		this.decidedAt = this.ms;
		return true;
	}

	answerShield(use: boolean) {
		if (this.ask?.kind !== 'shield' || !this.answerable) return;
		this.shielding = use;
		this.decidedAt = this.ms;
	}

	/* ---- the clock ---- */

	/** Lets time pass, and the battle with it. */
	tick(passed: number) {
		this.ms += passed;
		while (this.next) {
			if (this.ask) {
				const [answer, at] = this.answer(this.ask);
				if (answer === undefined || this.ms < at) return;
				const { start, until } = this.ask;
				this.held[this.log.entries.length] = at - start;
				this.picked = Math.max(0, (this.wantedNext === undefined ? until : Math.min(this.decidedAt, until)) - start);
				this.ask = undefined;
				this.shielding = undefined;
				this.wantedNext = undefined;
				this.tappedAt = -Infinity;
				this.script = this.advance(answer);
				continue;
			}
			const { kind, move } = this.next;
			const { shift, busy, resumed, fallen } = this.script;
			const turns = this.battle.getTurns();
			const [begins, ends] = [turnStart(turns, shift), turnStart(turns + 1, shift)];
			// the quiet turn after a Charged Move is over by the time the field is back: until then the player can still switch for free
			const start = { turn: Math.max(begins, resumed), end: ends, shield: Math.max(ends, busy), replace: fallen }[kind];
			if (this.ms < start) return;
			if (kind === 'turn' || kind === 'end') {
				this.script = this.advance();
			} else {
				const [warning, time] = kind === 'shield' ? [BEAT_MS + WARNING_MS, BEAT_MS + MINIGAME_MS] : [0, REPLACE_MS];
				this.ask = { kind, move, start, open: start + warning, until: start + time };
				this.script = this.build();
			}
		}
		this.ms = Math.min(this.ms, this.script.duration);
	}

	/** What the player has answered, or what is taken for an answer when their time is up, and the tick it counts from. */
	private answer({ kind, start, until }: Ask): [answer: number | boolean | undefined, at: number] {
		const late = this.ms >= until;
		// who comes next may have been called before it was asked
		const from = (ms: number) => Math.min(until, start + onTick(Math.max(0, ms - start)));
		if (kind === 'replace') {
			if (this.wantedNext !== undefined) return [this.wantedNext, from(this.decidedAt)];
			return [late ? this.reserves[0] : undefined, until];
		}
		if (this.shielding === undefined) return [late ? false : undefined, until];
		return [this.shielding, from(this.decidedAt + ANSWERED_MS)];
	}

	/** Who they have called in, asked as a turn they can switch in begins, and again as it ends. */
	private swap(): number | undefined {
		const slot = this.wantedNext;
		this.wantedNext = undefined;
		if (slot !== undefined && this.next?.kind === 'end') this.takeBack();
		return slot;
	}
	/** What the player does in a turn they can act in, asked by the engine. */
	private act(): 'fast' | number | undefined {
		this.idle = false;
		this.gaveWay = undefined;
		const wanted = this.take();
		if (wanted !== undefined) return wanted;
		if (this.auto || this.holding || this.ms - this.tappedAt <= TAP_MEMORY) {
			this.tappedAt = -Infinity;
			return 'fast';
		}
		this.idle = true;
		this.idleTurns++;
		return undefined;
	}
	/** The Charged Move they have called since the turn began, asked as it ends. */
	private call(): number | undefined {
		const wanted = this.take();
		if (wanted !== undefined) this.takeBack();
		return wanted;
	}
	/** What they did as the turn that ends began no longer counts: it was not idle after all, and a Fast Move gives way. */
	private takeBack() {
		if (this.idle) this.idleTurns--;
		this.idle = false;
		const turn = this.battle.getTurns();
		const begun = this.script.hits.findLast(
			({ entry }) => entry.actor === 0 && entry.category === 'fast' && entry.startTurn === turn
		);
		if (begun) {
			const { start, impact } = begun;
			const at = turnStart(turn + 1, this.script.shift);
			// it never lands
			this.gaveWay = { ...begun, start: Infinity, impact: Infinity, end: Infinity, halted: { start, impact, at } };
		}
	}
	/** Hands the Charged Move they have called over to the battle. */
	private take(): number | undefined {
		const { wanted } = this;
		this.wanted = undefined;
		if (wanted !== undefined && this.pressedMove) this.pressedMove.taken = true;
		return wanted;
	}

	/** Lets the engine go on to the next moment it stands still at. */
	private advance(answer?: number | boolean): StageScript {
		const { value, done } = this.steps.next(answer);
		this.next = done ? undefined : value;
		if (done) this.winner = winnerOf(this.log);
		const script = this.build();
		const { pressedMove: press } = this;
		if (press) {
			press.begins ??= script.hits.find(
				({ entry, start }) => entry.category === 'charged' && entry.actor === 0 && start >= press.at
			)?.start;
			const now = this.log.entries.at(-1)?.after[0];
			// the one that was to use it is gone, and it was not meant for who comes in
			if (now && (now.hp <= 0 || now.slot !== press.by)) {
				this.pressedMove = undefined;
				this.wanted = undefined;
			}
		}
		return script;
	}

	/** The script of what has happened, and of what has begun. */
	private build(): StageScript {
		const script = buildScript(this.log, this.held);
		if (!this.next) return script;
		if (this.gaveWay) script.hits.push(this.gaveWay);
		const { ask } = this;
		const now = this.log.entries.at(-1)?.after ?? this.log.start;
		const last = script.hits.findLast((h) => h.entry.category === 'charged');
		const { resumed } = script;
		// the clock stands still while the player is asked, and has not moved on yet
		const stopped = ask?.move ? { turn: this.battle.getTurns(), at: ask.start, shift: script.shift } : script.stopped;

		const begun: Array<StageHit> = this.battle
			.getPendingActions()
			.filter((action) => action.type === 'fast' && ask?.kind !== 'replace')
			.map((action) => {
				const actor = action.actor as 0 | 1;
				const { moveId, type, cooldown } = this.battle.getActive(actor).fastMove;
				// a Charged Move cuts it short: it lands in the turn right after
				const cut = last && last.entry.turn >= action.turn ? last.entry.turn + 1 : Infinity;
				const turn = Math.max(Math.min(action.turn + cooldown / TURN_MS - 1, cut), this.battle.getTurns());
				const entry = this.pending(now, { actor, moveId, type, category: 'fast', startTurn: action.turn, turn });
				const halted = haltOf(stopped, action.turn, action.turn + cooldown / TURN_MS - 1);
				// what is on when a Charged Move is called waits for it to be over
				const start = ask ? Infinity : Math.max(turnStart(action.turn, script.shift), resumed);
				const impact = ask ? Infinity : Math.max(turnStart(turn + 1, script.shift), resumed);
				return {
					entry,
					start,
					prepared: start,
					thrown: start,
					impact,
					back: start,
					end: impact,
					changes: [],
					stats: [],
					halted,
				};
			});
		if (ask?.move) {
			const { move, start } = ask;
			const actor = 1;
			const turn = this.battle.getTurns();
			const { moveId, type } = move;
			const entry = this.pending(now, { actor, moveId, type, category: 'charged', startTurn: turn, turn });
			entry.after[actor].energy -= move.energy;
			// Aegislash draws its blade whatever comes of it
			const { formChange, activeFormId } = this.battle.getActive(actor);
			if (formChange?.trigger === 'activate_charged')
				entry.after[actor].formId = formChange.alternativeFormId ?? activeFormId;
			const times = { prepared: start + BEAT_MS, thrown: Infinity, impact: Infinity, back: Infinity };
			begun.push({
				entry,
				start,
				...times,
				end: Infinity,
				changes: changesOf(entry, now, times),
				stats: [],
				hidden: true,
			});
		}
		// what the player is asked holds up the battle: in the middle of a turn, or after it
		const { kind } = this.next;
		const { shift, fallen } = script;
		const turns = this.battle.getTurns();
		let waiting: StageScript['pauses'] = [];
		if (kind === 'shield') waiting = [[turnStart(turns + 1, shift), Infinity, sceneTime(false)]];
		// the wait for the next switch goes on once there is someone to pick, not while the last one falls
		if (kind === 'replace')
			waiting = [
				[turnStart(turns, shift), fallen, 0],
				[fallen, Infinity, Infinity],
			];
		return {
			...script,
			pauses: [...script.pauses, ...waiting],
			events: [...script.events, ...begun],
			hits: [...script.hits, ...begun],
			result: Infinity,
			duration: Infinity,
		};
	}
	private pending(
		now: [SideState, SideState],
		move: Pick<MoveEntry, 'actor' | 'moveId' | 'type' | 'category' | 'startTurn' | 'turn'>
	): MoveEntry {
		return { ...move, damage: 0, shielded: false, after: [{ ...now[0] }, { ...now[1] }] };
	}
}

/** A battle with PvPoke's battle AI on both sides, move by move. The same teams always fight the same one. */
export const simulateTeams = (ctx: SimContext, slots: readonly [TeamSlots, TeamSlots], shields: Shields): BattleLog => {
	let seed = 20260623;
	const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
	const { battle } = teamUp(ctx, slots, shields);
	const log = newLog();
	const coaches = [new TrainingAI(0, battle, random), new TrainingAI(1, battle, random)] as const;
	const steps = battle.duel({ coaches, random }, log);
	while (!steps.next().done);
	return log;
};

/** Two teams before their battle. */
export const lineUp = (ctx: SimContext, slots: readonly [TeamSlots, TeamSlots], shields: Shields): BattleLog =>
	new Duel(ctx, slots, shields).log;
