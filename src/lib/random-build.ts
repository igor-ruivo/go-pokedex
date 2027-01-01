import type { IGamemasterPokemon } from '../DTOs/IGamemasterPokemon';
import type { TeamBuilderData } from '../DTOs/ITeamBuilder';
import { cpm } from '../utils/pokemon-helper';
import { cpAt } from './pvp-sim/cp';
import { BASE_MAX_LEVEL, maxLevelOf, type SlotIvs, type TeamSlotDescriptor } from './team-analysis';

/**
 * A Pokémon the way someone really has it: with good IVs, but seldom the very best ones, and now and then without the best moves. Only
 * for teams that are drawn at random; whoever the player picks comes perfect, as everywhere else.
 */

interface BuildData {
	builder: Pick<TeamBuilderData, 'moves' | 'pools' | 'forms'> | undefined;
	gamemaster: Readonly<Record<string, Pick<IGamemasterPokemon, 'types' | 'baseStats'>>>;
}

/** The least of the best stat product a spread can have and still be a good one. */
const GOOD = 0.97;
/** How often the IVs are the best there are: where CP is limited that takes a lot of luck, elsewhere it is what everyone looks for. */
const PERFECT = { capped: 0.15, open: 0.5 };
const NO_CAP = 10000;
/** How often one of the moves is another one: of a Pokémon whose best moves take an Elite TM or can't be learned anymore, and of any other. */
const WITHOUT_ELITE = 0.15;
const UNUSUAL = 0.05;
/** How close to the best of the other moves one has to be to be used instead. */
const AS_GOOD = 0.85;
/** What no one keeps on purpose, or only a Pokémon of another kind has (a purified one, a Super Max Mega). */
const NEVER = /^(FRUSTRATION|RETURN|STRUGGLE)$|_PLUS$/;

interface Spread {
	ivs: SlotIvs;
	level: number;
	product: number;
}

/** Every good spread of a Pokémon within a CP cap, each at the highest level it fits at, the best one first. */
export const goodSpreads = (
	base: IGamemasterPokemon['baseStats'],
	cpCap: number,
	ceiling = BASE_MAX_LEVEL
): Array<Spread> => {
	// the more of any of them, the more CP: it never fits at a higher level than with less
	const fit = (ivs: SlotIvs, from: number) => {
		let level = from;
		while (level > 1 && cpAt(base, ivs, level) > cpCap) level -= 0.5;
		return level;
	};
	const spreads: Array<Spread> = [];
	let best = 0;
	let withAtk = ceiling;
	for (let atk = 0; atk <= 15; atk++) {
		withAtk = fit([atk, 0, 0], withAtk);
		let withDef = withAtk;
		for (let def = 0; def <= 15; def++) {
			withDef = fit([atk, def, 0], withDef);
			let level = withDef;
			for (let hp = 0; hp <= 15; hp++) {
				const ivs: SlotIvs = [atk, def, hp];
				level = fit(ivs, level);
				const m = cpm[(level - 1) * 2];
				const product = (base.atk + atk) * m * (base.def + def) * m * Math.max(10, Math.floor((base.hp + hp) * m));
				best = Math.max(best, product);
				if (product >= best * GOOD) spreads.push({ ivs, level, product });
			}
		}
	}
	return spreads.filter(({ product }) => product >= best * GOOD).sort((a, b) => b.product - a.product);
};

const pickOf = <T>(all: ReadonlyArray<T>, random: () => number): T | undefined =>
	all[Math.floor(random() * all.length)];

/** The moves with one of them changed for the best of the others the Pokémon can easily have, or as they are when there is none. */
const withAnotherMove = (
	{ speciesId, moveset }: TeamSlotDescriptor,
	{ builder, gamemaster }: BuildData,
	random: () => number
): ReadonlyArray<string> => {
	const pool = builder?.pools?.[speciesId];
	if (!builder || !pool) return moveset;
	const hard = new Set([...pool.elite, ...pool.legacy]);
	const elite = moveset.filter((move) => hard.has(move));
	if (random() >= (elite.length > 0 ? WITHOUT_ELITE : UNUSUAL)) return moveset;

	const gone = pickOf(elite.length > 0 ? elite : moveset.slice(1), random);
	// Cramorant is nothing without the moves it catches its prey with
	if (!gone || builder.forms[speciesId]?.formChange?.moveIDs?.includes(gone)) return moveset;
	const isFast = gone === moveset[0];
	const types = gamemaster[speciesId].types.map((type) => String(type).toLowerCase());
	const worth = (id: string) => {
		const { type, power, energy, energyGain, turns } = builder.moves[id];
		const damage = power * (types.includes(type) ? 1.2 : 1);
		if (isFast) return (damage / turns) * (energyGain / turns);
		// a cheaper one is thrown more often, and two of one type are of little use
		const twice = moveset.slice(1).some((other) => other !== gone && builder.moves[other]?.type === type);
		return (damage / energy) * (1 - energy / 200) * (twice ? 0.7 : 1);
	};
	const others = (isFast ? pool.fast : pool.charged)
		.filter((id) => builder.moves[id] && !moveset.includes(id) && !hard.has(id) && !NEVER.test(id))
		.map((id) => ({ id, worth: worth(id) }));
	const best = Math.max(...others.map((other) => other.worth));
	const instead = pickOf(
		others.filter((other) => other.worth > 0 && other.worth >= best * AS_GOOD),
		random
	);
	return instead ? moveset.map((move) => (move === gone ? instead.id : move)) : moveset;
};

/** The same Pokémon as someone may have it. The better a spread, the more often it is the one. */
export const varyBuild = (
	slot: TeamSlotDescriptor,
	data: BuildData,
	cpCap: number,
	random: () => number
): TeamSlotDescriptor => {
	const moveset = withAnotherMove(slot, data, random);
	if (random() < (cpCap < NO_CAP ? PERFECT.capped : PERFECT.open)) return { ...slot, moveset };
	const base = data.builder?.forms[slot.speciesId]?.baseStats ?? data.gamemaster[slot.speciesId].baseStats;
	const spreads = goodSpreads(base, cpCap, maxLevelOf(slot));
	// as likely to be among the first ten as from the tenth to the hundredth
	const spread = spreads[Math.floor(spreads.length ** random())];
	if (!spread) return { ...slot, moveset };
	return { ...slot, moveset, ivs: spread.ivs, level: spread.level > BASE_MAX_LEVEL ? spread.level : undefined };
};
