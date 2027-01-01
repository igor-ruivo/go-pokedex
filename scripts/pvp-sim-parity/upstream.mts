// What go-pokedex copies by hand from elsewhere and neither the parity run nor dex-server's simulator guard would see changing:
//
//   pnpm run pvp-sim:upstream
//
//   - which of a Pokémon's battles are worth showing (`src/lib/counters.ts`), from PvPoke's Ranker.js;
//   - the AI one fights, and that fights every battle of teams (`src/lib/pvp-sim/training-ai.ts`), from PvPoke's TrainingAI.js and what
//     that goes by;
//   - which moves are a Mega's own “+” move, which deals more damage: by their names (`src/lib/pvp-sim/damage.ts`), as
//     dex-server's data doesn't say;
//   - the times of the Battle view, from the game's own settings (`COMBAT_SETTINGS` in its game master).
//
// Exits non-zero, saying what to do, when any of it is no longer what it was copied from. The daily parity workflow runs it too. It
// is on its own, and not in dex-server's guard, because the data of the day doesn't have to wait for it: none of it has a say in the
// threat score, but for the names of those moves, which only matter once there is a new one. What a battle that is played takes from PvPoke's Battle.js, ActionLogic.js, Pokemon.js and
// DamageCalculator.js is not here either: dex-server's guard has those four, whole.
import crypto from 'crypto';

import { REPLACE_MS } from '../../src/lib/battle-stage/duel';
import { COME_OUT_MS, FLYOUT_MS, MINIGAME_MS, TURN_MS } from '../../src/lib/battle-stage/script';
import { MAX_DUEL_TIME, SWITCH_TIME } from '../../src/lib/pvp-sim/battle';

const PVPOKE_URL = 'https://raw.githubusercontent.com/pvpoke/pvpoke/master/src/';
const AI = "the port of PvPoke's battle AI in src/lib/pvp-sim/training-ai.ts";
/** PvPoke's files, by the SHA-256 (of the file with `\r` stripped) of the version ours was checked against. */
const SOURCES: ReadonlyArray<{ path: string; hash: string; port: string }> = [
	{
		path: 'js/battle/rankers/Ranker.js',
		hash: '22025d2b74609d9da0f4ca53704736d907c8b4b7f56e47ccd8840f9ebffc2f2f',
		port: 'what decides its key matchups and counters to src/lib/counters.ts',
	},
	{
		path: 'js/training/TrainingAI.js',
		hash: 'b3f3f97b1bcd22a1aaeb9b1bf39e59e73186f4490580c6a34666a2932eb0424a',
		port: `what its AI does in a battle (not how it picks its teams) to ${AI}`,
	},
	{
		path: 'js/training/DecisionOption.js',
		hash: '1b399fd0e58a81d2f2c763e007cec3c3f13572c13cf76e87d0e1785eb0a68571',
		port: `it to ${AI}`,
	},
	{
		path: 'data/training/aiArchetypes.json',
		hash: 'eb9c51a1b159d01a88fb178b0f684c5acf4ceaeb77056308cd5cfeae8ad3812d',
		port: `what its highest level ("Champion") knows and how fast it reacts to ${AI}`,
	},
	{
		path: 'js/pokemon/Player.js',
		hash: '6b2873ebf6dce8b1beae9f213f02b6cd8878a6cbb9b928b29e89653cb0c42199',
		port: 'the clock of the switches to src/lib/pvp-sim/battle.ts (`SWITCH_TIME`, `passSwitchTime`)',
	},
];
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

const checkSource = async ({ path, hash: ours, port }: (typeof SOURCES)[number]): Promise<Array<string>> => {
	const text = await (await download(PVPOKE_URL + path)).text();
	const hash = crypto.createHash('sha256').update(text.replace(/\r/g, '')).digest('hex');
	if (hash === ours) return [];
	return [
		`PvPoke's ${path} changed. See what is new in https://github.com/pvpoke/pvpoke/commits/master/src/${path}, port ${port}, if any of that did, and then set its hash in this script to ${hash}.`,
	];
};

const checkMegaMoves = async (): Promise<Array<string>> => {
	const { moves } = (await (await download(`${PVPOKE_URL}data/gamemaster.json`)).json()) as {
		moves: Array<{ moveId: string; isMegaMove?: boolean }>;
	};
	return moves
		.filter(({ moveId, isMegaMove }) => Boolean(isMegaMove) !== moveId.endsWith('_PLUS'))
		.map(
			({ moveId, isMegaMove }) =>
				`PvPoke's ${moveId} is ${isMegaMove ? '' : 'not '}a Mega's own move, and its name says otherwise: update isMegaMove in src/lib/pvp-sim/damage.ts.`
		);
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

const problems = (await Promise.all([...SOURCES.map(checkSource), checkMegaMoves(), checkCombatSettings()])).flat();
if (problems.length > 0) {
	console.error(problems.map((problem) => `✗ ${problem}`).join('\n'));
	process.exit(1);
}
console.log(
	`Upstream OK: ${SOURCES.length} of PvPoke's files, the names of the Megas' own moves and ${Object.keys(COMBAT_SETTINGS).length} of the game's combat settings are as we have them.`
);
