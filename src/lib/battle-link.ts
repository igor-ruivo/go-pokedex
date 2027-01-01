import type { IGamemasterPokemon } from '../DTOs/IGamemasterPokemon';
import type { RankedTeam } from '../DTOs/ITeamBuilder';
import { SHIELD_COUNTS, type ShieldCount, type Shields } from './battle-sim';
import {
	assignRoles,
	decodeTeam,
	defenseProfile,
	encodeTeam,
	isBuddy,
	MAX_MOVES,
	offenseProfile,
	type RoleScores,
	speciesFamilyKey,
	TEAM_ROLES,
	type TeamSlotDescriptor,
} from './team-analysis';
import type { TeamRulesData } from './team-combinations';
import { sanitizeTeam } from './team-sanitize';

/**
 * A battle as a link: `?a=azumarill-BUBBLE-ICE_BEAM-PLAY_ROUGH&b=medicham&s=1-2`. Each side is written like a member of a
 * team (moves, IVs, level); a species id on its own is that Pokémon with its recommended moves. A battle of teams is the same
 * with three on each side, the one that starts first: `?vs=3&a=azumarill,medicham,…&b=…`. The opponent's can have gaps (`b=,swampert,`):
 * whoever is not named, or all of them without a `b`, is a surprise.
 */

/** All of them, as a battle in the game begins. A team has them for all of the battle. (A counter's battle has its own, in its link.) */
export const DEFAULT_SHIELDS: Shields = [2, 2];

interface FighterData extends TeamRulesData {
	rankList: Readonly<
		Record<string, { speciesId: string; rank: number; moveset: ReadonlyArray<string> } & Partial<RoleScores>>
	>;
}

/** A Pokémon as the league's ranking plays it, or `undefined` when the league doesn't rank it. */
export const recommendedFighter = (speciesId: string, data: FighterData): TeamSlotDescriptor | undefined => {
	const ranked = data.rankList[speciesId];
	if (!ranked || !data.gamemaster[speciesId]) return undefined;
	return { speciesId, moveset: ranked.moveset.filter((m) => m !== 'none').slice(0, MAX_MOVES) };
};

/** One side of the link. Each is checked on its own: unlike a team, a battle can be a Pokémon against itself. */
export const decodeFighter = (raw: string | null, data: FighterData): TeamSlotDescriptor | undefined => {
	if (!raw) return undefined;
	if (!raw.includes('-')) return recommendedFighter(raw, data);
	return sanitizeTeam(decodeTeam(raw).slice(0, 1), data)[0];
};

export const encodeFighter = (slot: TeamSlotDescriptor): string => encodeTeam([slot]);

const isShieldCount = (n: number): n is ShieldCount => (SHIELD_COUNTS as ReadonlyArray<number>).includes(n);

export const decodeShields = (raw: string | null): Shields => {
	const match = /^(\d)-(\d)$/.exec(raw ?? '');
	const [first, second] = [Number(match?.[1]), Number(match?.[2])];
	return match && isShieldCount(first) && isShieldCount(second) ? [first, second] : DEFAULT_SHIELDS;
};

export const encodeShields = (shields: Shields): string => shields.join('-');

/** Who fights when the link doesn't say: the league's best-ranked Pokémon that isn't in the battle yet. */
export const defaultFighter = (data: FighterData, taken?: string): TeamSlotDescriptor | undefined => {
	let best: FighterData['rankList'][string] | undefined;
	for (const entry of Object.values(data.rankList)) {
		if (entry.speciesId === taken || !data.gamemaster[entry.speciesId]) continue;
		if (!best || entry.rank < best.rank) best = entry;
	}
	return best && recommendedFighter(best.speciesId, data);
};

/* ---- three against three ---- */

export const LINEUP_SIZE = 3;

/** A whole team that the league allows, or nothing. */
const wholeTeam = (slots: ReadonlyArray<TeamSlotDescriptor | undefined>, data: FighterData) => {
	const team = sanitizeTeam(
		slots.filter((slot) => slot !== undefined),
		data
	);
	return team.length === LINEUP_SIZE ? team : undefined;
};

export const decodeLineup = (
	raw: string | null | undefined,
	data: FighterData
): Array<TeamSlotDescriptor> | undefined =>
	raw
		? wholeTeam(
				raw.split(',').map((member) => decodeFighter(member, data)),
				data
			)
		: undefined;

/** An opponent's team with the places nobody was picked for left open; nothing when that is all of them. */
export type OpenLineup = ReadonlyArray<TeamSlotDescriptor | undefined>;

export const decodeOpenLineup = (raw: string | null | undefined, data: FighterData): OpenLineup | undefined => {
	const slots: Array<TeamSlotDescriptor | undefined> = [];
	for (const member of (raw ?? '').split(',').slice(0, LINEUP_SIZE)) {
		const slot = decodeFighter(member, data);
		slots.push(slot && fits(slots, slot, data) ? slot : undefined);
	}
	while (slots.length < LINEUP_SIZE) slots.push(undefined);
	return slots.some(Boolean) ? slots : undefined;
};
export const encodeOpenLineup = (slots: OpenLineup): string =>
	slots.map((slot) => (slot ? encodeFighter(slot) : '')).join(',');

/** The league's best Pokémon, as deep as an opponent goes. */
const bestRanked = (data: FighterData) =>
	Object.values(data.rankList)
		.filter((entry) => data.gamemaster[entry.speciesId])
		.sort((a, b) => a.rank - b.rank)
		.slice(0, DRAW_FROM)
		.map((entry) => entry.speciesId);

/** Whether the league allows one more Pokémon next to those of a team. */
const fits = (team: OpenLineup, slot: TeamSlotDescriptor, data: FighterData) => {
	const all = [...team.filter((s) => s !== undefined), slot];
	return sanitizeTeam(all, data).length === all.length;
};

/**
 * Puts a Pokémon in a place of a team, or in place of the one of its kind that is there already (a Shadow, its normal form and every Mega
 * of it are one): the player's own build instead of another one. A second Mega has no place. If it is a Best Buddy, nobody else is.
 */
export const placeInLineup = (
	team: OpenLineup,
	place: number,
	slot: TeamSlotDescriptor,
	data: FighterData
): { team: OpenLineup; place: number } | undefined => {
	const familyOf = (id: string) => speciesFamilyKey(id, (x) => data.gamemaster[x]);
	const twin = team.findIndex((other) => other && familyOf(other.speciesId) === familyOf(slot.speciesId));
	const at = twin < 0 ? place : twin;
	const isMega = (id: string) => !!data.gamemaster[id]?.isMega;
	if (isMega(slot.speciesId) && team.some((other, i) => i !== at && other && isMega(other.speciesId))) return undefined;
	return {
		place: at,
		team: team.map((other, i) =>
			i === at
				? slot
				: other && isBuddy(other) && isBuddy(slot)
					? { speciesId: other.speciesId, moveset: other.moveset }
					: other
		),
	};
};

/** Fills the open places of a team with the first of `pool` that can be in it, or with the best-ranked Pokémon that can. */
export const fillLineup = (
	open: OpenLineup | undefined,
	pool: ReadonlyArray<TeamSlotDescriptor>,
	data: FighterData
): Array<TeamSlotDescriptor> | undefined => {
	const team = Array.from({ length: LINEUP_SIZE }, (_, i) => open?.[i]);
	const fill = (from: ReadonlyArray<TeamSlotDescriptor>) => {
		for (let i = 0; i < LINEUP_SIZE; i++) team[i] ??= from.find((slot) => fits(team, slot, data));
	};
	fill(pool);
	if (!team.every(Boolean)) fill(bestRanked(data).flatMap((id) => recommendedFighter(id, data) ?? []));
	return wholeTeam(team, data);
};

/** How deep into the league's ranking a team goes, and how often each place is drawn next to the one before it. */
const DRAW_FROM = 100;
const NEXT_PLACE = 0.97;
/** The more teams the best one is chosen from, the better its types go together, and the less of a surprise it is. */
const DRAWS = 6;

/** In the order they are best played: who leads, who comes in, who closes. */
const inRoles = (team: ReadonlyArray<TeamSlotDescriptor>, data: FighterData): Array<TeamSlotDescriptor> => {
	const roles = assignRoles(
		team.map(({ speciesId }) => {
			const { lead, switch: swap, closer } = data.rankList[speciesId];
			return lead === undefined || swap === undefined || closer === undefined
				? undefined
				: { lead, switch: swap, closer };
		})
	);
	return roles ? TEAM_ROLES.map((role) => team[roles.order[role]]) : [...team];
};

/**
 * A team to fight with or against: one of the league's best `teams`, when they are known. First comes one of the league's best Pokémon, the
 * higher its place the more often, and then a team it is in, so that it isn't always the few that are in most of them. Without such a team
 * it is the one of a few made of the best Pokémon whose types cover each other best. Nobody of `recent` is in it, as long as there are
 * others.
 */
export const drawLineup = (
	data: FighterData & { gamemaster: Readonly<Record<string, Pick<IGamemasterPokemon, 'types'>>> },
	random: () => number,
	recent: ReadonlyArray<TeamSlotDescriptor> = [],
	teams: ReadonlyArray<Pick<RankedTeam, 'members'>> = []
): Array<TeamSlotDescriptor> | undefined => {
	const everyone = bestRanked(data);
	if (everyone.length < LINEUP_SIZE) return undefined;
	const familyOf = (id: string) => speciesFamilyKey(id, (x) => data.gamemaster[x]);
	const seen = new Set(recent.map(({ speciesId }) => familyOf(speciesId)));
	const isNew = (id: string) => !seen.has(familyOf(id));
	const others = everyone.filter(isNew);
	const pool = others.length >= 2 * LINEUP_SIZE ? others : everyone;
	const all = 1 - NEXT_PLACE ** pool.length;
	const oneOf = () => pool[Math.min(pool.length - 1, Math.floor(Math.log(1 - random() * all) / Math.log(NEXT_PLACE)))];
	const isLast = (team: ReadonlyArray<TeamSlotDescriptor>) =>
		recent.length > 0 && team.every(({ speciesId }) => recent.some((slot) => slot.speciesId === speciesId));

	const star = oneOf();
	const ranked = teams.filter(
		({ members }) =>
			members.some(({ speciesId }) => speciesId === star) && members.every(({ speciesId }) => isNew(speciesId))
	);
	if (ranked.length > 0) {
		const { members } = ranked[Math.floor(random() * ranked.length)];
		// with the moves of today's ranking
		const team = wholeTeam(
			members.map((member) => (member.superMega ? member : recommendedFighter(member.speciesId, data))),
			data
		);
		if (team) return inRoles(team, data);
	}

	const typesOf = (team: ReadonlyArray<TeamSlotDescriptor>) =>
		defenseProfile(team.map(({ speciesId }) => data.gamemaster[speciesId].types.map(String))).score +
		offenseProfile(team.map(({ moveset }) => moveset.flatMap((move) => data.builder?.moves[move]?.type ?? []))).score;
	let best: { team: Array<TeamSlotDescriptor>; score: number } | undefined;
	for (let drawn = 0, tries = 0; drawn < DRAWS && tries < DRAWS * 50; tries++) {
		const team = wholeTeam(
			Array.from({ length: LINEUP_SIZE }, () => recommendedFighter(oneOf(), data)),
			data
		);
		if (!team || isLast(team)) continue;
		drawn++;
		const score = typesOf(team);
		if (!best || score > best.score) best = { team, score };
	}
	return best && inRoles(best.team, data);
};
