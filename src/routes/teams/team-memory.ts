import { isTeamLeague, type TeamLeague } from '../../DTOs/ITeamBuilder';
import { DEFAULT_SHIELDS, encodeShields, LINEUP_SIZE } from '../../lib/battle-link';
import { ConfigKeys, readPersistentValue, writePersistentValue } from '../../utils/persistent-configs-handler';

/**
 * The last team picked, remembered for the browser tab's session (sessionStorage): leave the Teams page and come
 * back — by the nav, or from another page — and the team you were on is still there. One team per league, plus the
 * league you were last on. Every access is guarded: storage can be missing or blocked (private windows, blocked
 * site data), and the page has to work the same without it.
 */
const KEY = 'go-pokedex:teams:last';

interface Memory {
	league?: TeamLeague;
	/** `encodeTeam` strings, by league. */
	teams: Partial<Record<TeamLeague, string>>;
}

const read = (): Memory => {
	try {
		const raw = window.sessionStorage.getItem(KEY);
		const parsed = raw ? (JSON.parse(raw) as Partial<Memory>) : undefined;
		return {
			...(isTeamLeague(parsed?.league) ? { league: parsed.league } : {}),
			teams: parsed?.teams && typeof parsed.teams === 'object' ? parsed.teams : {},
		};
	} catch {
		return { teams: {} };
	}
};

const write = (memory: Memory) => {
	try {
		window.sessionStorage.setItem(KEY, JSON.stringify(memory));
	} catch {
		// storage unavailable — nothing to remember
	}
};

/** The league last visited on the Teams page, if any. */
export const lastTeamLeague = (): TeamLeague | undefined => read().league;

/** The team last picked in `league` (an `encodeTeam` string), if any. */
export const lastTeamFor = (league: TeamLeague): string | undefined => read().teams[league];

const isWhole = (encoded: string) => encoded.split(',').filter(Boolean).length === LINEUP_SIZE;

export const rememberTeam = (league: TeamLeague, encoded: string) => {
	// a whole team is also the one to fight with next, whichever way the player gets to the battle
	const lineup = lastLineups.get(league);
	if (lineup && isWhole(encoded)) lastLineups.set(league, { ...lineup, a: encoded });
	const memory = read();
	if (memory.teams[league] === encoded && memory.league === league) return;
	write({ league, teams: { ...memory.teams, [league]: encoded } });
};

/** A team that was deliberately cleared must not come back the next time the page opens. */
export const forgetTeam = (league: TeamLeague) => {
	const memory = read();
	const teams = { ...memory.teams };
	delete teams[league];
	write({ ...memory, league, teams });
};

/**
 * The teams last seen in each league's battle of three against three, for as long as the site stays open, and whether the opponent was
 * kept a secret. The player's own (`a`) can have places nobody was picked for yet.
 */
export const lastLineups = new Map<TeamLeague, { a: string | null; b: string | null; s: string; hidden: boolean }>();

/**
 * Who the player last fought with in each league, a team and a Pokémon on its own: kept in the browser for good, to go on with on the next
 * visit. Nothing else is ever put on the player's side for them.
 */
type Fought = Partial<Record<TeamLeague, { team?: string; single?: string }>>;
export const parseFought = (raw: string | null): Fought => {
	try {
		const parsed = JSON.parse(raw ?? '') as unknown;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Fought) : {};
	} catch {
		return {};
	}
};
export const lastFought = (league: TeamLeague, format: 'team' | 'single'): string | undefined => {
	const encoded: unknown = parseFought(readPersistentValue(ConfigKeys.LastFought))[league]?.[format];
	return typeof encoded === 'string' ? encoded : undefined;
};
export const rememberFought = (league: TeamLeague, format: 'team' | 'single', encoded: string) => {
	if (lastFought(league, format) === encoded) return;
	const all = parseFought(readPersistentValue(ConfigKeys.LastFought));
	writePersistentValue(
		ConfigKeys.LastFought,
		JSON.stringify({ ...all, [league]: { ...all[league], [format]: encoded } })
	);
};

/** The team to go on with in the builder after a battle: its own, or else the one the player had there. */
export const builtFrom = (league: TeamLeague): string | undefined => {
	const fought = lastLineups.get(league)?.a;
	return lastTeamFor(league) ?? (fought && isWhole(fought) ? fought : undefined);
};

/** The battle of a team (an `encodeTeam` string), as a link: against whoever was there last, under the same rules. */
export const battleWith = (league: TeamLeague, team: string): string => {
	const last = lastLineups.get(league);
	return new URLSearchParams({
		league,
		vs: '3',
		a: team,
		...(last?.b ? { b: last.b } : {}),
		...(last && last.s !== encodeShields(DEFAULT_SHIELDS) ? { s: last.s } : {}),
	}).toString();
};
