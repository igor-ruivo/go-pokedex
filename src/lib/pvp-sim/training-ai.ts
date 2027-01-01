import { decideAction } from './action-logic';
import { type Coach, type Side, SimBattle } from './battle';
import { calculateDamage } from './damage';
import type { SimPokemon } from './pokemon';
import { type BattleAction, createAction, type SimMove } from './types';

/**
 * PvPoke's `TrainingAI`: who one fights there under "Training", at its highest level. It decides on switches, on shields, on baiting and on
 * farming energy, by simulating the matchup from where it stands (`SimBattle.simulate`) a few dozen times whenever something has
 * changed. Which move that comes to in a turn is up to `action-logic.ts`, as in any simulation.
 *
 * It is a line-for-line port, quirks included, like the rest of this folder. What is gone is what "Champion" (`aiArchetypes.json`) has no use
 * for: it has every strategy the code asks about, reacts in no time and knows the energy of the opponent exactly. It does not know
 * more than a player could: not who else the other team has, nor which Charged Move is coming at it.
 *
 * There, one of the two sides is always a person. Here there may be one of these on each side, so none touches what the other one has
 * settled on for its own Pokémon.
 */

type Strategy = 'DEFAULT' | 'BAIT_SHIELDS' | 'FARM' | 'SWITCH_BASIC' | 'SWITCH_FARM';
type Scenario = 'BOTH_BAIT' | 'NEITHER_BAIT' | 'NO_BAIT' | 'FARM';

/** Something to choose, and how many lots it has in the draw. */
type Option<T> = [name: T, weight: number];

/** How much a scenario counts by the shields each side has in it. */
const SHIELD_WEIGHTS = [4, 4, 1];
/** How long it takes to send in the next Pokémon, in milliseconds: at once, or while its clock for the next switch runs down… */
const PICK_TIME = 500;
/** …for a while from this on, but no longer than so much more. */
const STALL_TIME = 2000;
const MOST_STALLED = 5000;

export class TrainingAI implements Coach {
	private readonly ring = new SimBattle();
	private readonly other: Side;
	private strategy: Strategy = 'DEFAULT';
	private previousStrategy: Strategy | undefined;
	/** How the matchup would go if nobody baited, as of the last time it was judged. */
	private noBait = 0;

	constructor(
		private readonly side: Side,
		private readonly battle: SimBattle,
		private readonly random: () => number
	) {
		this.other = side === 0 ? 1 : 0;
	}

	private remaining(side: Side): number {
		return this.battle.getTeam(side).filter((poke) => poke.hp > 0).length;
	}

	/** `evaluateMatchup`: judges the matchup and settles on a strategy for it. */
	evaluate() {
		const { battle, side, other } = this;
		const pokemon = battle.getActive(side);
		const opponent = battle.getActive(other);
		const [baits, farms] = [opponent.baitShields, opponent.farmEnergy];

		const bothBait = this.runScenario('BOTH_BAIT', pokemon, opponent);
		const neitherBait = this.runScenario('NEITHER_BAIT', pokemon, opponent);
		const noBait = this.runScenario('NO_BAIT', pokemon, opponent);
		const farm = this.runScenario('FARM', pokemon, opponent);
		this.noBait = noBait;

		const overallRating = (bothBait + neitherBait + noBait) / 3;
		const options: Array<Option<Strategy>> = [];
		let totalSwitchWeight = 0;

		const [ownTimer, theirTimer] = [battle.getSwitchWait(side), battle.getSwitchWait(other)];
		const [ownLeft, theirLeft] = [this.remaining(side), this.remaining(other)];
		const health = pokemon.hp / pokemon.stats.hp;

		if (ownTimer === 0 && ownLeft > 1) {
			const switchThreshold = theirLeft > 1 ? 450 : 500;
			let switchWeight = Math.floor(Math.max((switchThreshold - overallRating) / 10, 0));
			let canCounterSwitch = false;

			// Is the opponent switch locked and is there a better Pokémon for it?
			if (theirTimer > 30000) {
				for (const mate of battle.getTeam(side)) {
					if (mate.hp <= 0 || mate === pokemon) continue;
					const rating = this.runScenario('NO_BAIT', mate, opponent);

					if (rating - 500 > (Math.max(overallRating, 500) - 500) * 1.2) {
						switchWeight += Math.round((rating - overallRating) / 10);
						canCounterSwitch = true;
					}
				}
			}

			// Don't switch when HP is low
			if (theirTimer - ownTimer < 30 && health <= 0.25 && theirLeft > 1) switchWeight = 0;
			options.push(['SWITCH_BASIC', switchWeight]);
			totalSwitchWeight += switchWeight;

			// See if it's feasible to build up energy before switching
			const oppFastTurns = opponent.fastMove.cooldown / 500;
			const dpt = opponent.fastMove.damage / oppFastTurns;
			const percentPerTurn = (dpt / pokemon.stats.hp) * 100;
			let weightFactor = Math.pow(Math.round(Math.max(3 - percentPerTurn, 0)), 2);

			// Switch immediately if it failed to before a Charged Move
			if (this.previousStrategy === 'SWITCH_FARM') weightFactor = 0;
			if (percentPerTurn > 3) weightFactor = 0;
			if (opponent.fastMove.energyGain / oppFastTurns < 3) weightFactor = 0;
			if (health < 0.5 && theirLeft > 1) weightFactor = 0.1;
			if (canCounterSwitch) weightFactor = 0.1;
			if (health < 0.25) weightFactor = 0;

			totalSwitchWeight += switchWeight * weightFactor;
			options.push(['SWITCH_FARM', Math.floor(switchWeight * weightFactor)]);
		}

		// If there's a decent chance this Pokémon really shouldn't switch out, add other actions
		if (totalSwitchWeight < 10) {
			options.push(['DEFAULT', 1]);

			if (opponent.shields > 0 && pokemon.chargedMoves.length > 1) {
				let baitWeight = Math.max(Math.round((bothBait - noBait) / 20), 1);

				// If the moves are very close in DPE, prefer the one that costs less
				if (
					bothBait >= 500 &&
					pokemon.chargedMoves.length === 2 &&
					Math.abs(pokemon.chargedMoves[0].dpe - pokemon.chargedMoves[1].dpe) <= 0.1
				) {
					baitWeight += 5;
				}
				// If behind on shields, bait more
				if (pokemon.shields < opponent.shields) baitWeight += 2;
				// If this matchup is very bad, consider not baiting
				if (overallRating < 250) baitWeight = 1;
				// For Skull Bash specifically, prefer not to bait
				if (pokemon.bestChargedMove?.moveId === 'SKULL_BASH' && ownLeft > 1) baitWeight = 0;
				// If the Pokémon has very low health, don't bait
				if (health < 0.25 && pokemon.energy < 70) baitWeight = 0;

				options.push(['BAIT_SHIELDS', baitWeight]);

				// If its most powerful Charged Move doesn't threaten shields, be less likely to bait
				const biggestDamage = Math.max(0, ...pokemon.chargedMoves.map((move) => move.damage));
				if (biggestDamage < pokemon.hp * 0.9 && !pokemon.getBoostMove()) {
					options.push(['DEFAULT', Math.ceil(pokemon.hp / biggestDamage)]);
				}
			}

			let farmWeight = Math.round((farm - 600) / 20);
			// Farm if that wins and the opponent is low on energy
			if (opponent.energy < 20 && farm > 500) farmWeight += 12;
			// Don't farm against the last Pokémon
			if (theirLeft < 2) farmWeight = 0;
			// Make very certain to farm if that looks like a winning strategy
			if (farmWeight >= 15) farmWeight *= 5;
			options.push(['FARM', farmWeight]);
		}

		this.follow(this.choose(options));
		[opponent.baitShields, opponent.farmEnergy] = [baits, farms];
	}

	/**
	 * `runScenario`: the rating a Pokémon would end with, from 0 to 1000, if the matchup went on from here one against one. It is a mean over
	 * all the shields that could still be used in it.
	 *
	 * As there, the two are the real ones, and are put back as they were. Here that is all of it: what those battles leave behind there, in the
	 * real one too, is listed with the other accidents that aren't copied (`SimBattle`).
	 */
	private runScenario(type: Scenario, pokemon: SimPokemon, opponent: SimPokemon): number {
		const { battle, ring } = this;
		const pair = [pokemon, opponent] as const;
		const before = pair.map((poke) => {
			const { index, shields, hasActed, chargedMovesOnly, faintSource, statBuffs } = poke;
			const { startHp, startEnergy, startCooldown, startingShields, startFormId, startStatBuffs } = poke;
			const native: [number, number] = [poke.nativeStatBuffs[0], poke.nativeStatBuffs[1]];
			const starts = { startHp, startEnergy, startCooldown, startingShields, startFormId, startStatBuffs };
			// one that isn't on the field would come in with those of its form
			const [attack, defense] = poke === battle.getActive(index as Side) ? statBuffs : native;

			poke.startHp = poke.hp;
			poke.startEnergy = poke.energy;
			poke.startCooldown = poke.cooldown;
			poke.startingShields = poke.shields;
			poke.startFormId = poke.activeFormId;
			// `reset` adds those of the form twice: as it takes the form, and once more
			poke.startStatBuffs = [attack - 2 * native[0], defense - 2 * native[1]];

			return { shields, native, starts, now: { index, hasActed, chargedMovesOnly, faintSource, statBuffs } };
		});
		const asTheyWere = () => pair.forEach((poke, i) => (poke.nativeStatBuffs = [...before[i].native]));

		const baits = type === 'BOTH_BAIT' || type === 'FARM' ? 1 : 0;
		for (const poke of pair) {
			poke.baitShields = baits;
			poke.farmEnergy = false;
		}
		pokemon.farmEnergy = type === 'FARM';

		ring.setNewPokemon(pokemon, 0);
		ring.setNewPokemon(opponent, 1);

		let [sum, totalWeight] = [0, 0];
		for (let i = 0; i <= before[0].shields; i++) {
			for (let n = 0; n <= before[1].shields; n++) {
				pokemon.startingShields = i;
				opponent.startingShields = n;
				asTheyWere();
				ring.simulate();

				const weight = SHIELD_WEIGHTS[i] * SHIELD_WEIGHTS[n];
				totalWeight += weight;
				sum += pokemon.getBattleRating() * weight;
			}
		}

		asTheyWere();
		pair.forEach((poke, i) => (poke.startingShields = before[i].shields));
		// each figures its moves against the other one
		for (const poke of pair) poke.reset();
		pair.forEach((poke, i) => {
			Object.assign(poke, before[i].starts, before[i].now);
			poke.farmEnergy = false;
			poke.setBattle(battle);
		});
		return sum / totalWeight;
	}

	/** `chooseOption`: draws one of them by lot. When none has any, it is the first. */
	private choose<T>(options: ReadonlyArray<Option<T>>): T {
		const lots = options.map(([, weight]) => Math.max(0, Math.ceil(weight)));
		let drawn = Math.floor(this.random() * lots.reduce((sum, n) => sum + n, 0));
		for (const [i, n] of lots.entries()) {
			if (drawn < n) return options[i][0];
			drawn -= n;
		}
		return options[0][0];
	}

	/** `processStrategy`: has the Pokémon on the field go by a strategy. */
	private follow(strategy: Strategy) {
		this.previousStrategy = this.strategy;
		this.strategy = strategy;

		const pokemon = this.battle.getActive(this.side);
		switch (strategy) {
			case 'SWITCH_FARM':
			case 'FARM':
				pokemon.farmEnergy = true;
				break;
			case 'DEFAULT':
				pokemon.baitShields = 0;
				pokemon.farmEnergy = false;
				break;
			case 'BAIT_SHIELDS':
				pokemon.baitShields = 1;
				pokemon.farmEnergy = false;
				break;
			default:
				break;
		}
	}

	/** `decideAction`: what it does in a turn it can act in; `undefined` is a Fast Move. */
	act(): BattleAction | undefined {
		const { battle, side, other, random } = this;
		const poke = battle.getActive(side);
		const opponent = battle.getActive(other);
		const turn = battle.getTurns();
		const switches = () => this.strategy === 'SWITCH_BASIC' || this.strategy === 'SWITCH_FARM';

		poke.resetMoves();

		// How much could they do to it after one more Fast Move?
		let extraFastMoves = Math.floor((poke.fastMove.cooldown - opponent.cooldown) / opponent.fastMove.cooldown);
		// Give some extra room for overfarming
		if (!switches()) extraFastMoves++;
		if (opponent.cooldown > 0 && opponent.cooldown < poke.fastMove.cooldown)
			extraFastMoves = Math.max(extraFastMoves, 1);

		const futureEnergy = opponent.energy + extraFastMoves * opponent.fastMove.energyGain;
		const futureDamage = potentialDamage(opponent, poke, futureEnergy);

		// Stop farming if they're about to get a lethal Charged Move
		if (futureDamage >= poke.hp && this.strategy === 'FARM') {
			this.strategy = 'DEFAULT';
			this.follow('DEFAULT');
		}

		if (switches() && battle.getSwitchWait(side) === 0) {
			const performSwitch =
				this.strategy === 'SWITCH_BASIC' ||
				// The opponent is close to a damaging Charged Move
				futureDamage >= poke.hp ||
				futureDamage >= poke.stats.hp * 0.14 ||
				poke.hp / poke.stats.hp < 0.2;
			if (performSwitch) return createAction('switch', side, turn, this.next(), poke.priority);
		}

		// Potentially farm more energy than needed
		if (this.noBait > 450 && !switches() && this.remaining(other) > 1) {
			// Be likely to if the opponent is low on energy
			let overfarmChance = 2 + Math.round((50 - opponent.energy) / 10);

			if (futureDamage >= poke.hp || futureDamage >= poke.stats.hp * 0.15) overfarmChance = -1;
			if (poke.energy === 100) overfarmChance = -1;
			if (poke.chargedMoves.some(({ moveId }) => moveId === 'POWER_UP_PUNCH' || moveId === 'ACID_SPRAY')) {
				overfarmChance = -1;
			}
			if (poke.hp / poke.stats.hp < 0.2) overfarmChance = -1;

			if (Math.floor(random() * overfarmChance) > 0) return undefined;
		}

		poke.resetMoves();
		return decideAction(battle, poke, opponent);
	}

	/** `decideSwitch`: who comes in, by their place in the team. */
	next(): number {
		const { battle, side, other } = this;
		const poke = battle.getActive(side);
		const opponent = battle.getActive(other);
		const [baits, farms] = [opponent.baitShields, opponent.farmEnergy];
		const options: Array<Option<number>> = [];

		battle.getTeam(side).forEach((mate, slot) => {
			if (mate.hp <= 0 || mate === poke) return;
			const average = this.runScenario('NO_BAIT', mate, opponent);
			let weight: number;

			// Dramatically scale weight based on winning or losing
			if (average < 500) {
				weight = Math.round(Math.pow(average / 100, 4) / 20);
			} else if (battle.getSwitchWait(other) > 10 || poke.hp <= 0) {
				// If the opponent is switch locked, favor the hard counter
				weight = Math.round(Math.pow((average - 250) / 100, 4));
			} else {
				// If the opponent isn't switch locked, favor the softer counter
				weight = Math.round(Math.pow((1000 - average) / 100, 4));
			}
			options.push([slot, Math.max(1, weight)]);
		});
		[opponent.baitShields, opponent.farmEnergy] = [baits, farms];

		options.sort((a, b) => b[1] - a[1]);
		if (options.length > 1 && options[0][1] > options[1][1] * 4) options.splice(1, 1);
		return this.choose(options);
	}

	/** How long it takes to send in who comes for one that fainted. With a switch still to wait for, it lets that clock run down for a while. */
	pickTime(): number {
		const timer = this.battle.getSwitchWait(this.side);
		if (timer === 0 || this.remaining(this.side) <= 1) return PICK_TIME;
		return Math.floor(this.random() * Math.min(timer - 1000, MOST_STALLED)) + STALL_TIME;
	}

	/** `decideShield`: whether it shields a Charged Move that is coming. Which one that is, it can only guess. */
	shields(): boolean {
		const { battle, side, other } = this;
		const attacker = battle.getActive(other);
		const defender = battle.getActive(side);
		const [baits, farms] = [attacker.baitShields, attacker.farmEnergy];

		// First, how hot are we looking in this current matchup?
		const currentRating = this.runScenario('NO_BAIT', defender, attacker);
		[attacker.baitShields, attacker.farmEnergy] = [baits, farms];

		const left = this.remaining(side);
		const { shields } = defender;

		// Which move do we think the attacker is using?
		const moves = attacker.chargedMoves
			.filter((move) => attacker.energy >= move.energy)
			.sort((a, b) => b.damage - a.damage);
		const guesses: Array<Option<SimMove>> = [];
		moves.forEach((move, i) => {
			let moveWeight = 1;

			// Is the opponent low on HP? Probably the higher damage move
			if (i === 0 && attacker.hp / attacker.stats.hp <= 0.25) {
				moveWeight += 8;
				if (move.moveId === 'ACID_SPRAY') moveWeight += 12;
			}
			// Be more cautious when you have more shields
			if (i === 0) moveWeight += shields;
			// Am I the last Pokémon and will this move faint me? Better protect myself
			if (left === 1 && move.damage >= defender.hp) moveWeight += 4;
			// Is this move lower damage and higher energy? Definitely the other one, then
			if (i === 1 && move.damage < moves[0].damage && move.energy >= moves[0].energy && move.moveId !== 'ACID_SPRAY') {
				guesses[0][1] += 20;
			}
			guesses.push([move, moveWeight]);
		});
		if (guesses.length === 0) return false;
		const { damage } = this.choose(guesses);

		let yesWeight = 4;
		let noWeight = 4;

		// Will this attack hurt?
		const damageWeight = Math.min(Math.round((damage / Math.max(defender.hp, defender.stats.hp / 2)) * 10), 10);

		// Prefer shielding high damage moves over low damage moves
		if (damageWeight >= 5) yesWeight += (damageWeight - 3) * (shields + 1);
		else noWeight += (8 - damageWeight) * 2;

		// Prefer to shield hard hitting or knockout moves in good matchups over bad matchups
		if (damageWeight >= 6 || damage + attacker.fastMove.damage * 2 >= defender.hp) {
			if (left > 1) {
				const even = defender.hp / defender.stats.hp < 0.35 ? 500 : 400;
				// If we're locked in, prefer to shield good matchups and let bad matchups go
				const rating = (currentRating - even) * (battle.getSwitchWait(side) > 0 ? 2 : 1);

				yesWeight += Math.round((rating / 100) * damageWeight);
				noWeight += Math.round((-rating / 100) * (10 - damageWeight));
			} else {
				yesWeight += damageWeight;
				noWeight -= damageWeight;
			}
		}

		// Is this Pokémon close to a move that will faint or seriously injure the attacker? (Upstream means the defender's own moves, but
		// weighs the one it has guessed.)
		for (const move of defender.chargedMoves) {
			const turnsAway =
				Math.ceil((move.energy - defender.energy) / defender.fastMove.energyGain) * (defender.fastMove.cooldown / 500);
			if ((damage >= attacker.hp || damage >= defender.stats.hp * 0.8) && turnsAway <= 1) yesWeight += 4;
		}

		// Preserve shield advantage where possible. (In a losing matchup upstream would save even more of them, but compares the wrong thing.)
		if (left > 1 && attacker.shields >= shields && defender.shieldsUsed > 0) yesWeight = Math.round(yesWeight / 2);

		// Is this the last Pokémon remaining? If so, protect it at all costs
		if (left === 1) {
			yesWeight *= 2;
			noWeight = Math.round(noWeight / 4);
		}

		// If one of these options is significantly more weighted than the other, make it the only option
		if (yesWeight / noWeight >= 4) noWeight = 0;
		else if (noWeight / yesWeight >= 4) yesWeight = 0;

		return this.choose<boolean>([
			[true, yesWeight],
			[false, noWeight],
		]);
	}
}

/** `calculatePotentialDamage`: how much a Pokémon could do with that much energy, using the best of its Charged Moves as often as it lasts. */
const potentialDamage = (attacker: SimPokemon, defender: SimPokemon, energy: number): number =>
	Math.max(
		0,
		...attacker.chargedMoves.map((move) => Math.floor(energy / move.energy) * calculateDamage(attacker, defender, move))
	);
