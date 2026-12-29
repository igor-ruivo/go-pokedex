// What go-pokedex copies by hand from elsewhere and neither the parity run nor dex-server's simulator guard would see changing:
//
//   pnpm run pvp-sim:upstream
//
//   - which of a Pokémon's battles are worth showing (`src/lib/counters.ts`), from PvPoke's Ranker.js;
//   - the times of the Battle view, from the game's own settings (`COMBAT_SETTINGS` in its game master).
//
// Exits non-zero, saying what to do, when either is no longer what it was copied from. The daily parity workflow runs it too. It
// is on its own, and not in dex-server's guard, because neither has a say in the simulator or the threat score: the data of the day
// doesn't have to wait for it.
import crypto from 'crypto';

import { REPLACE_MS } from '../../src/lib/battle-stage/duel';
import { COME_OUT_MS, FLYOUT_MS, MINIGAME_MS, TURN_MS } from '../../src/lib/battle-stage/script';
import { MAX_DUEL_TIME, SWITCH_TIME } from '../../src/lib/pvp-sim/battle';

const RANKER_URL = 'https://raw.githubusercontent.com/pvpoke/pvpoke/master/src/js/battle/rankers/Ranker.js';
/** SHA-256 (of the file with `\r` stripped) of the version `counters.ts` was checked against. */
const RANKER_HASH = '22025d2b74609d9da0f4ca53704736d907c8b4b7f56e47ccd8840f9ebffc2f2f';
const GAME_MASTER_URL = 'https://raw.githubusercontent.com/PokeMiners/game_masters/master/latest/latest.json';

const TURNS = TURN_MS / 1000;
/** Every setting of the game that the Battle view follows, with what we have for it. */
const COMBAT_SETTINGS: Record<string, { ours: number; where: string }> = {
	turnDurationSeconds: { ours: TURNS, where: 'TURN_MS in battle-stage/script.ts' },
	roundDurationSeconds: { ours: MAX_DUEL_TIME / 1000, where: 'MAX_DUEL_TIME in pvp-sim/battle.ts' },
	minigameDurationSeconds: { ours: MINIGAME_MS / 1000, where: 'MINIGAME_MS in battle-stage/script.ts' },
	changePokemonDurationSeconds: { ours: REPLACE_MS / 1000, where: 'REPLACE_MS in battle-stage/duel.ts' },
	quickSwapCooldownDurationSeconds: { ours: SWITCH_TIME / 1000, where: 'SWITCH_TIME in pvp-sim/battle.ts' },
	flyinDurationTurns: { ours: COME_OUT_MS / TURN_MS, where: 'COME_OUT_MS in battle-stage/script.ts' },
	...Object.fromEntries(
		['superEffective', 'normalEffective', 'notVeryEffective', 'blockedEffective'].map((hit) => [
			`${hit}FlyoutDurationTurns`,
			{ ours: FLYOUT_MS / TURN_MS, where: 'FLYOUT_MS in battle-stage/script.ts' },
		])
	),
};

const download = async (url: string) => {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`Couldn't download ${url} (HTTP ${res.status})`);
	return res;
};

const checkRanker = async (): Promise<Array<string>> => {
	const text = await (await download(RANKER_URL)).text();
	const hash = crypto.createHash('sha256').update(text.replace(/\r/g, '')).digest('hex');
	if (hash === RANKER_HASH) return [];
	return [
		`PvPoke's Ranker.js changed. See what is new in https://github.com/pvpoke/pvpoke/commits/master/src/js/battle/rankers/Ranker.js, port to src/lib/counters.ts what decides its key matchups and counters, if anything, and then set RANKER_HASH in this script to ${hash}.`,
	];
};

const checkCombatSettings = async (): Promise<Array<string>> => {
	const templates = (await (await download(GAME_MASTER_URL)).json()) as Array<{
		templateId: string;
		data?: { combatSettings?: Record<string, unknown> };
	}>;
	const settings = templates.find((t) => t.templateId === 'COMBAT_SETTINGS')?.data?.combatSettings;
	if (!settings) return ['The game master has no COMBAT_SETTINGS any more: find where the times of a battle are now.'];
	return Object.entries(COMBAT_SETTINGS)
		.filter(([name, { ours }]) => settings[name] !== ours)
		.map(
			([name, { ours, where }]) =>
				`The game's ${name} is ${JSON.stringify(settings[name]) ?? 'gone'}, and ours is ${ours}: update ${where}.`
		);
};

const problems = (await Promise.all([checkRanker(), checkCombatSettings()])).flat();
if (problems.length > 0) {
	console.error(problems.map((problem) => `✗ ${problem}`).join('\n'));
	process.exit(1);
}
console.log(
	`Upstream OK: PvPoke's Ranker.js and ${Object.keys(COMBAT_SETTINGS).length} of the game's combat settings are as we have them.`
);
