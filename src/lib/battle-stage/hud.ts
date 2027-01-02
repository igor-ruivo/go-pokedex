import type { SideState } from '../pvp-sim/battle';
import { benchForm, isReflex, isThrown } from './forms';
import {
	alpha,
	clamp01,
	type Ctx,
	easeIn,
	easeOut,
	fitText,
	glow,
	mix,
	noise,
	outlined,
	type Point,
	roundRect,
	wrapText,
} from './paint';
import {
	CALL_MS,
	COME_OUT_MS,
	COUNTDOWN_MS,
	INTRO_MS,
	lastFormAt,
	sceneAt,
	SETTLE_MS,
	type StageHit,
	STATS_MS,
	switchWaitAt,
} from './script';
import { STAGE_W } from './stadium';
import {
	chargedOf,
	type Effect,
	pokemonOf,
	type Screen,
	type Side,
	type Stage,
	type StageMove,
	tookDecoy,
	typeColor,
	typeShades,
	verdictOf,
	type View,
} from './stage';

/**
 * What is written over the battle, where the game writes it: measured on screenshots of it, in points of a screen `STAGE_W` wide.
 * What is at the top is so far below the room for the phone's camera, what is at the bottom so far above the end of the screen.
 * The buttons are only drawn here: the ones that are pressed are laid over them (see BattleStage.tsx).
 */
export const LAYOUT = {
	types: { x: 16.45, y: 2.5, r: 8.35, gap: 20.9 },
	plate: { x: 8.2, y: 16.3, w: 151.1, h: 44.2, r: 9.5 },
	run: { x: 31.7, y: 96.3, r: 21.3 },
	ring: { x: 196.5, y: 34, r: 35 },
	said: { y: 103, h: 66 },
	/** What became of the stats: its end, as a part of the height and so just over the opponent, its plates and their lines. */
	stats: { end: 0.355, size: 16, small: 10.5, line: 18, gap: 7, edge: 5, r: 18, arrow: 28 },
	bar: { w: 113, h: 11.3 },
	/** The teammates, always in sight: the first one the higher. */
	card: { x: 327.7, size: 54.7, up: [362.7, 285.3] },
	move: { gap: 149.6, up: 91.3, r: 37.7, waiting: 30 },
	/** With three of them: how far apart the outer two are, and how much higher the one in the middle is. */
	three: { gap: 223.4, raised: 46.6 },
	/** How far a move is charged: its type, the bar, and the percentage after it. */
	charge: { up: 91.3, disc: 24, x: 48, w: 246, h: 18, text: 341 },
	prompt: { x: 17.6, w: 358, up: 288 },
	shield: { x: 197.7, up: 136, w: 88, h: 98 },
	notNow: { up: 43.7 },
	/** Who can come in for the one that fainted. */
	next: { gap: 124, up: 200, w: 100, h: 142 },
} as const;

const INK = '#29657a';
const STAT_UP = '#1f9a72';
const STAT_DOWN = '#c2404f';
const HP_GOOD = '#1fffbc';
const HP_HALF = '#ffd03d';
const HP_LOW = '#f06566';
const HP_LOST = '#ff9a02';

const hpColor = (share: number) => (share > 0.5 ? HP_GOOD : share > 0.2 ? HP_HALF : HP_LOW);

const font = (stage: Stage, size: number, weight = 700) => `${weight} ${size}px ${stage.font}`;

/** The biggest size a text fits a width at, and that font set. */
const fitSize = (ctx: Ctx, stage: Stage, text: string, size: number, least: number, width: number, weight = 700) => {
	ctx.font = font(stage, size, weight);
	const wide = ctx.measureText(text).width;
	const k = Math.max(least, wide > width ? (size * width) / wide : size);
	ctx.font = font(stage, k, weight);
	return k;
};

const disc = (ctx: Ctx, x: number, y: number, r: number, fill: string | CanvasGradient) => {
	ctx.beginPath();
	ctx.arc(x, y, r, 0, Math.PI * 2);
	ctx.fillStyle = fill;
	ctx.fill();
};

const typeFill = (ctx: Ctx, type: string, y: number, r: number) => {
	const fill = ctx.createLinearGradient(0, y - r, 0, y + r);
	typeShades(type).forEach((color, i) => fill.addColorStop(i, color));
	return fill;
};

const stamp = (ctx: Ctx, image: CanvasImageSource | undefined, x: number, y: number, w: number, h = w) => {
	if (image) ctx.drawImage(image, x - w / 2, y - h / 2, w, h);
};

/**
 * Where the button of each Charged Move is: its middle from the left, how much higher than the others it is, and the key that presses it. Two
 * are side by side. The third one of a Mega Pokémon, its “+” move, is between them and higher, wherever it is in the moveset; its key comes
 * after those of the teammates, which are the same for every Pokémon.
 */
export const movePlaces = (
	charged: ReadonlyArray<{ id: string }>
): Array<{ x: number; raised: number; key: number }> => {
	const { move, three } = LAYOUT;
	const plus = charged.findIndex(({ id }) => id.endsWith('_PLUS'));
	const middle = charged.length < 3 ? undefined : plus < 0 ? charged.length - 1 : plus;
	const row = charged.map((_, i) => i).filter((i) => i !== middle);
	const gap = middle === undefined ? move.gap : three.gap;
	return charged.map((_, i) => {
		if (i === middle) return { x: STAGE_W / 2, raised: three.raised, key: MIDDLE_KEY };
		const at = row.indexOf(i);
		return { x: STAGE_W / 2 + (at - (row.length - 1) / 2) * gap, raised: 0, key: at + 1 };
	});
};
export const MIDDLE_KEY = 5;

const stampType = (
	ctx: Ctx,
	stage: Stage,
	type: string,
	tone: 'white' | 'dark',
	at: Point,
	size: number,
	opacity: number
) => {
	const before = ctx.globalAlpha;
	ctx.globalAlpha = before * opacity;
	stamp(ctx, stage.typeIcon(type, tone), at.x, at.y, size);
	ctx.globalAlpha = before;
};
/** The disc of a move that is not charged yet… */
const darkDisc = (ctx: Ctx, stage: Stage, type: string, at: Point, size: number) => {
	const r = size * 0.88;
	disc(ctx, at.x, at.y, size, 'rgb(28 36 66 / 0.78)');
	disc(ctx, at.x, at.y, r, alpha(mix(typeShades(type)[0], '#241a30', 0.72), 0.7));
	stampType(ctx, stage, type, 'dark', at, r * 1.15, 0.4);
};
/** …and of one that is, without its icon. */
const litDisc = (ctx: Ctx, type: string, at: Point, size: number) => {
	const r = size * 0.9;
	disc(ctx, at.x, at.y, size, '#ffffff');
	disc(ctx, at.x, at.y, r, typeFill(ctx, type, at.y, r));
};

/* ---- at the top ------------------------------------------------------------------------------------------------------ */

/** A side's name plate: its types over it, then its name and CP, and the Poké Balls and Protect Shields it has left. */
const drawPlate = (ctx: Ctx, stage: Stage, side: Side, state: SideState, start: SideState, inset: number) => {
	const { types, plate } = LAYOUT;
	const mirror = (x: number) => (side === 0 ? x : STAGE_W - x);
	const info = pokemonOf(stage, side, state);

	const own = stage.typesOf(state.formId, side, state.slot);
	const row = inset + types.y;
	own.forEach((type, i) => {
		const x = mirror(types.x + types.gap * (side === 0 ? i : own.length - 1 - i));
		disc(ctx, x, row, types.r, typeFill(ctx, type, row, types.r));
		stamp(ctx, stage.typeIcon(type, 'white'), x, row, types.r * 1.25);
	});
	// not in the game, which tells it once and leaves it at that
	let cursor = types.x + types.gap * own.length - types.r + 2;
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'center';
	for (const [label, stages] of [
		[stage.text.atk, state.buffs[0]],
		[stage.text.def, state.buffs[1]],
	] as const) {
		if (stages === 0) continue;
		const chip = `${label} ${stages > 0 ? '+' : '−'}${Math.abs(stages)}`;
		ctx.font = font(stage, 9.5, 900);
		const w = ctx.measureText(chip).width + 9;
		const x = side === 0 ? cursor : STAGE_W - cursor - w;
		roundRect(ctx, x, row - 7, w, 14, 7);
		ctx.fillStyle = stages > 0 ? STAT_UP : STAT_DOWN;
		ctx.fill();
		ctx.fillStyle = '#ffffff';
		ctx.fillText(chip, x + w / 2, row + 0.5);
		cursor += w + 4;
	}

	const top = inset + plate.y;
	roundRect(ctx, side === 0 ? plate.x : STAGE_W - plate.x - plate.w, top, plate.w, plate.h, plate.r);
	ctx.fillStyle = 'rgb(255 255 255 / 0.82)';
	ctx.fill();

	ctx.textBaseline = 'alphabetic';
	ctx.font = font(stage, 11.4);
	ctx.fillStyle = INK;
	const cp = `${stage.text.cp} ${info.cp}`;
	const cpWidth = ctx.measureText(cp).width;
	const base = top + 17.4;
	ctx.textAlign = side === 0 ? 'right' : 'left';
	ctx.fillText(cp, mirror(154.7), base);
	ctx.textAlign = side === 0 ? 'left' : 'right';
	ctx.fillText(fitText(ctx, info.name, 154.7 - 16.2 - cpWidth - 7), mirror(16.2), base);

	const line = top + 31.7;
	const left = start.team
		.map((_, slot) => (slot === state.slot ? state.hp : state.team[slot]) > 0)
		.filter(Boolean).length;
	start.team.forEach((_, i) => {
		stamp(ctx, i < left ? stage.art.ball : stage.art.ballOut, mirror(21 + 21.35 * i), line, 14.4);
	});
	// the ones that are used are the furthest from the balls
	const from = 21 + 21.35 * Math.max(3, start.team.length) + 8;
	for (let i = 0; i < start.shields; i++) {
		stamp(ctx, i < state.shields ? stage.art.shield : stage.art.shieldUsed, mirror(from + 18 * i), line, 13.6, 14);
	}
};

const drawRun = (ctx: Ctx, stage: Stage, inset: number) => {
	const { x, y, r } = LAYOUT.run;
	stamp(ctx, stage.art.run, x, inset + y, r * 2);
};

/** The time there is to answer, running out around its seconds. */
const drawRing = (ctx: Ctx, stage: Stage, left: number, whole: number, inset: number) => {
	const { x, r } = LAYOUT.ring;
	const y = inset + LAYOUT.ring.y;
	const share = clamp01(left / whole);
	disc(ctx, x, y, r, 'rgb(32 52 94 / 0.86)');
	ctx.lineWidth = 3.4;
	ctx.beginPath();
	ctx.arc(x, y, r * 0.755, 0, Math.PI * 2);
	ctx.strokeStyle = 'rgb(255 255 255 / 0.2)';
	ctx.stroke();
	ctx.beginPath();
	ctx.arc(x, y, r * 0.755, -Math.PI / 2 + Math.PI * 2 * (1 - share), Math.PI * 1.5);
	ctx.strokeStyle = '#ffffff';
	ctx.stroke();
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.font = font(stage, 33);
	ctx.fillStyle = '#ffffff';
	ctx.fillText(String(Math.max(0, Math.floor(left / 1000))), x, y + 1.5);
};

/** When the next Charged Move takes the camera away. */
const nextScene = (stage: Stage, { back }: StageHit) =>
	stage.script.hits.find(({ start, entry }) => start >= back && isThrown(entry))?.start ?? Infinity;

/** Who used what. */
const drawSaid = (ctx: Ctx, stage: Stage, ms: number, inset: number) => {
	/** Everything there is to say at this moment: the last of it is what is said. */
	let last: { from: number; to: number; say: () => string | undefined } | undefined;
	const tell = (from: number, to: number, say: () => string | undefined) => {
		if (ms >= from && ms < to && (!last || from >= last.from)) last = { from, to, say };
	};
	for (const hit of stage.script.hits) {
		if (hit.start > ms) continue;
		const { actor, moveId, after, category } = hit.entry;
		if (category === 'charged' && !hit.hidden) {
			tell(isReflex(hit.entry) ? hit.start : hit.thrown, hit.back, () =>
				stage.text.used(pokemonOf(stage, actor, after[actor]).name, stage.moveName(moveId))
			);
		}
		const next = nextScene(stage, hit);
		for (const { side, slot, by, to, at } of hit.changes) {
			if (by === 'spat' || by === 'other') continue;
			tell(at, Math.min(at + 1700, next), () => stage.text.turned(by, stage.teams[side][slot].name, to));
		}
	}
	const text = last?.say();
	if (!last || !text || ms >= stage.script.result) return;
	const a = Math.min(clamp01((ms - last.from) / 160), clamp01((last.to - ms) / 200));
	const { y, h } = LAYOUT.said;
	ctx.save();
	ctx.globalAlpha *= a;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const size = fitSize(ctx, stage, text, 20, 15, STAGE_W - 60);
	const lines = wrapText(ctx, text, STAGE_W - 60);
	const w = Math.max(...lines.map((line) => ctx.measureText(line).width)) + 29;
	roundRect(ctx, (STAGE_W - w) / 2, inset + y, w, h, 20);
	ctx.fillStyle = 'rgb(20 26 48 / 0.42)';
	ctx.fill();
	ctx.fillStyle = '#ffffff';
	lines.forEach((line, i) => {
		ctx.fillText(line, STAGE_W / 2, inset + y + h / 2 + 1 + (i - (lines.length - 1) / 2) * size * 1.25);
	});
	ctx.restore();
};

/** One chevron for each stage a stat goes up or down, three at most. */
const drawChevrons = (ctx: Ctx, by: number, x: number, y: number) => {
	const count = Math.min(3, Math.abs(by));
	const up = by > 0 ? -1 : 1;
	ctx.lineWidth = 2.4;
	ctx.lineCap = ctx.lineJoin = 'round';
	ctx.strokeStyle = by > 0 ? STAT_UP : STAT_DOWN;
	for (let i = 0; i < count; i++) {
		const middle = y + (i - (count - 1) / 2) * 5.6;
		ctx.beginPath();
		ctx.moveTo(x - 6, middle - up * 2.8);
		ctx.lineTo(x, middle + up * 2.8);
		ctx.lineTo(x + 6, middle - up * 2.8);
		ctx.stroke();
	}
	ctx.lineCap = 'butt';
	ctx.lineJoin = 'miter';
};

const STATS_IN = 200;
/**
 * What the last Charged Move did to the Attack and Defense of either side, once the field is back in sight: over the middle of it, on
 * a plate like the ones at the top for each Pokémon it did something to.
 */
const drawStats = (ctx: Ctx, stage: Stage, ms: number, h: number) => {
	// it is there already as the field comes back
	const hit = stage.script.hits.findLast(({ stats, back }) => stats.length > 0 && back - STATS_IN <= ms);
	if (!hit || ms >= stage.script.result) return;
	const to = Math.min(hit.back + STATS_MS, nextScene(stage, hit));
	if (ms >= to) return;
	const { end, size, small, line, gap, edge, r, arrow } = LAYOUT.stats;
	const text = edge + r * 2 + 10;
	const room = STAGE_W - 48 - text - arrow - 16;
	const plates = ([1, 0] as const)
		.map((side) => ({ side, told: hit.stats.filter((change) => change.side === side) }))
		.filter(({ told }) => told.length > 0)
		.map(({ side, told }) => {
			ctx.font = font(stage, small);
			const whose = stage.text.whose[side];
			const least = ctx.measureText(whose).width;
			const lines = told.map(({ stat, by }) => {
				const said = stage.text.stat(stat, by);
				return { by, said, fit: fitSize(ctx, stage, said, size, 12, room, 800), wide: ctx.measureText(said).width };
			});
			return {
				side,
				whose,
				lines,
				wide: Math.max(least, ...lines.map(({ wide }) => wide)),
				high: edge * 2 + Math.max(r * 2, small + 8 + lines.length * line),
			};
		});
	// all of them as wide as the widest, so that they stand in line
	const w = text + Math.max(...plates.map(({ wide }) => wide)) + arrow + 16;
	const left = (STAGE_W - w) / 2;
	const since = clamp01((ms - hit.back + STATS_IN) / STATS_IN);
	ctx.save();
	ctx.globalAlpha *= Math.min(since, clamp01((to - ms) / 200));
	if (!stage.calm) ctx.translate(0, 8 * (1 - easeOut(since)));
	ctx.textBaseline = 'middle';
	let top = h * end - plates.reduce((sum, { high }) => sum + high + gap, -gap);
	for (const { side, whose, lines, high } of plates) {
		roundRect(ctx, left, top, w, high, (edge * 2 + r * 2) / 2);
		ctx.fillStyle = 'rgb(255 255 255 / 0.92)';
		ctx.fill();
		const at = { x: left + edge + r, y: top + high / 2 };
		disc(ctx, at.x, at.y, r, 'rgb(41 101 122 / 0.14)');
		const { formId, slot } = hit.entry.after[side];
		const sprite = stage.sprite(formId, side === 0 ? 'card' : 'front', side, slot);
		if (sprite) {
			const k = (r * 1.6) / Math.max(sprite.w, sprite.h);
			stamp(ctx, sprite.image, at.x, at.y, sprite.w * k, sprite.h * k);
		}
		let y = top + (high - small - 4 - lines.length * line) / 2;
		ctx.textAlign = 'left';
		ctx.font = font(stage, small);
		ctx.fillStyle = 'rgb(41 101 122 / 0.75)';
		ctx.fillText(whose, left + text, y + small / 2 + 0.5);
		y += small + 4;
		for (const { by, said, fit } of lines) {
			ctx.font = font(stage, fit, 800);
			ctx.fillStyle = INK;
			ctx.fillText(said, left + text, y + line / 2);
			// next to its own line, where there are two
			drawChevrons(ctx, by, left + w - 16 - 6, lines.length > 1 ? y + line / 2 - 0.5 : at.y);
			y += line;
		}
		top += high + gap;
	}
	ctx.restore();
};

/* ---- over a Pokémon ----
/* ---- over a Pokémon -------------------------------------------------------------------------------------------------- */

/** Its HP, what it has just lost in orange; and, over it, how it was hit. */
export const drawBar = (
	ctx: Ctx,
	stage: Stage,
	x: number,
	y: number,
	hp: { share: number; before: number },
	said: { effect: Effect; blocked: boolean } | undefined
) => {
	const { w, h } = LAYOUT.bar;
	const left = x - w / 2;
	const top = y - h / 2;
	ctx.fillStyle = 'rgb(16 26 62 / 0.62)';
	ctx.fillRect(left, top, w, h);
	const inner = w - 5;
	const fill = (share: number, color: string) => {
		if (share <= 0) return;
		ctx.fillStyle = color;
		ctx.fillRect(left + 2.5, top + 2.4, inner * share, h - 4.8);
	};
	fill(hp.before, HP_LOST);
	fill(hp.share, hpColor(hp.share));
	ctx.lineWidth = 1.3;
	ctx.strokeStyle = said?.effect === 'weak' ? '#80b3f6' : '#ffffff';
	ctx.strokeRect(left + 0.65, top + 0.65, w - 1.3, h - 1.3);
	const text = said?.blocked ? stage.text.blocked : said?.effect && stage.text[said.effect];
	if (!text) return;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'alphabetic';
	fitSize(ctx, stage, text, 13, 10, STAGE_W - 24);
	const half = ctx.measureText(text).width / 2 + 5;
	outlined(ctx, text, Math.max(half, Math.min(STAGE_W - half, x)), top - 4.5, '#ffffff', 2.6);
};

/** How long the damage of a hit is told. */
const TOLD_MS = 1000;
/** What these hits took off a side, over the one that took them: small for a Fast Move, big for a Charged Move. */
export const drawDamage = (
	ctx: Ctx,
	stage: Stage,
	hits: ReadonlyArray<StageHit>,
	side: Side,
	at: { middle: Point; w: number; view: View },
	since: number,
	ms: number
) => {
	const taken = hits.filter(({ entry }) => entry.actor !== side && entry.damage > 0);
	taken.forEach((hit, i) => {
		const { damage, category, shielded } = hit.entry;
		const t = (ms - hit.impact) / TOLD_MS;
		// what the one that stood there before took is not this one's
		if (t < 0 || t >= 1 || hit.impact <= since) return;
		const big = category === 'charged' && !shielded && !tookDecoy(hit);
		const effect = verdictOf(stage, hit);
		const size = isReflex(hit.entry) ? 40 : big ? 58 : at.view === 'front' ? 23 : 29;
		// one after the other they are not in each other's way
		const aside = category === 'charged' ? 0 : (i % 2 ? 1 : -1) * Math.min(38, at.w * 0.2);
		ctx.save();
		ctx.globalAlpha *= clamp01((1 - t) * 3);
		const x = Math.max(size, Math.min(STAGE_W - size, at.middle.x + aside));
		ctx.translate(x, at.middle.y - easeOut(t) * (big ? 40 : 52));
		const pop = stage.calm ? 1 : 1.55 - 0.55 * easeOut(clamp01(t * 6));
		ctx.scale(pop, pop);
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.font = font(stage, size, 900);
		const color = effect === 'strong' ? '#ffd27a' : effect === 'weak' ? '#b9cbee' : '#ffffff';
		outlined(ctx, `−${damage}`, 0, 0, color, Math.max(3.4, size * 0.13));
		ctx.restore();
	});
};

/* ---- at the bottom --------------------------------------------------------------------------------------------------- */

/** The energy a move has beyond the one it takes is the start of the next: its own colour, deeper. */
const deep = (color: string) => {
	const n = Number.parseInt(color.slice(1), 16);
	const at = (shift: number) => Math.round((((n >> shift) & 255) ** 2 / 255) * 0.95);
	return `rgb(${at(16)} ${at(8)} ${at(0)})`;
};

/** How long the button of a Charged Move takes to react to being pressed. */
const PRESS_MS = 500;
/** How big it is meanwhile: pushed in, then springing back. */
const pressed = (t: number) =>
	t < 0.14 ? 1 - 1.15 * t : 1 - 0.16 * Math.exp(-4 * (t - 0.14)) * Math.cos(18 * (t - 0.14));
/** The light a press sends out, `t` 0..1: two rings, one after the other. */
const drawPress = (ctx: Ctx, type: string, at: Point, t: number) => {
	if (t < 0 || t >= 1) return;
	const [color] = typeShades(type);
	const { r } = LAYOUT.move;
	for (const late of [0, 0.22]) {
		const k = clamp01((t - late) / (1 - late));
		if (k <= 0) continue;
		ctx.beginPath();
		ctx.arc(at.x, at.y, r * (1 + 0.95 * easeOut(k)), 0, Math.PI * 2);
		ctx.lineWidth = 8 * (1 - k) + 0.5;
		ctx.strokeStyle = alpha(mix(color, '#ffffff', late ? 0.35 : 0.75), 0.95 * (1 - k));
		ctx.stroke();
	}
};

/** Under a Charged Move, charged or not: what it would do to the opponent that is there. */
const drawEffect = (ctx: Ctx, stage: Stage, effect: Effect, x: number, y: number) => {
	if (!effect) return;
	const label = effect === 'strong' ? stage.text.strongLabel : stage.text.weakLabel;
	fitSize(ctx, stage, label, 11.6, 8, LAYOUT.move.gap - 16);
	ctx.fillStyle = effect === 'strong' ? '#e0a04a' : '#9fb4da';
	ctx.fillText(label, x, y);
};

/** A Charged Move: a dark disc that fills up with energy, and a button once there is enough. `h` is where the screen ends for it. */
const drawMove = (
	ctx: Ctx,
	stage: Stage,
	move: StageMove,
	energy: number,
	effect: Effect,
	x: number,
	h: number,
	ms: number,
	press: { at: number; waiting: boolean } | undefined
) => {
	const { up, r: full, waiting } = LAYOUT.move;
	const at = { x, y: h - up };
	const share = move.cost > 0 ? clamp01(energy / move.cost) : 0;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const name = stage.caps(move.name);
	const [color] = typeShades(move.type);

	if (share < 1) {
		darkDisc(ctx, stage, move.type, at, waiting);
		const r = waiting * 0.88;
		if (share > 0) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(x - waiting, at.y + r - 2 * r * share, waiting * 2, 2 * r * share);
			ctx.clip();
			disc(ctx, x, at.y, r, alpha(mix(color, '#c04a56', 0.12), 0.86));
			stampType(ctx, stage, move.type, 'white', at, r * 1.15, 0.45);
			ctx.restore();
		}
		fitSize(ctx, stage, name, 12.3, 8, LAYOUT.move.gap - 8);
		ctx.fillStyle = 'rgb(255 255 255 / 0.5)';
		ctx.fillText(fitText(ctx, name, LAYOUT.move.gap - 6), x, h - 46.3);
		drawEffect(ctx, stage, effect, x, h - 29);
		return;
	}

	const since = press ? (ms - press.at) / PRESS_MS : 1;
	const reacting = since >= 0 && since < 1;
	const beat = stage.calm ? 0 : 0.5 + 0.5 * Math.sin(ms / 260);
	glow(ctx, x, at.y, full * (press?.waiting ? 1.85 : 1.42 + 0.06 * beat), color, press?.waiting ? 0.8 : 0.5);
	const size = full * (reacting && !stage.calm ? pressed(since) : 1);
	const r = size * 0.9;
	litDisc(ctx, move.type, at, size);
	const more = clamp01(energy / move.cost - 1);
	if (more > 0.01) {
		ctx.save();
		ctx.beginPath();
		ctx.arc(x, at.y, r, 0, Math.PI * 2);
		ctx.clip();
		const level = at.y + r - 2 * r * more;
		ctx.fillStyle = deep(color);
		ctx.fillRect(x - r, level, r * 2, r * 2);
		const edge = ctx.createLinearGradient(0, level - 5, 0, level);
		edge.addColorStop(0, 'rgb(255 255 255 / 0)');
		edge.addColorStop(1, 'rgb(255 255 255 / 0.75)');
		ctx.fillStyle = edge;
		ctx.fillRect(x - r, level - 5, r * 2, 5);
		ctx.restore();
	}
	stampType(ctx, stage, move.type, 'white', at, r * 1.15, 1);
	if (reacting) {
		disc(ctx, x, at.y, size, `rgb(255 255 255 / ${0.7 * (1 - clamp01(since * 2.2))})`);
		drawPress(ctx, move.type, at, since);
	}
	if (press?.waiting) {
		// it is coming, as soon as the Fast Move that is on is over
		const from = stage.calm ? -Math.PI / 2 : ms / 130;
		ctx.lineWidth = 3.4;
		ctx.lineCap = 'round';
		ctx.strokeStyle = '#ffffff';
		ctx.beginPath();
		ctx.arc(x, at.y, full + 6.5, from, from + Math.PI * (stage.calm ? 2 : 1.3));
		ctx.stroke();
		ctx.lineCap = 'butt';
	}
	const width = LAYOUT.move.gap - 6;
	fitSize(ctx, stage, name, 14, 9, width);
	outlined(ctx, fitText(ctx, name, width), x, h - 35, '#ffffff', 1.6);
	drawEffect(ctx, stage, effect, x, h - 16);
};
/** The two teammates that wait for their turn, in the order of the team, each always in its own place. */
export const matesOf = (team: number, active: number): Array<number> =>
	Array.from({ length: team }, (_, slot) => slot).filter((slot) => slot !== active);

/** A teammate to send in: its CP, its picture and its HP. After a switch a light veil is wiped off it as the time passes. */
const drawCard = (
	ctx: Ctx,
	stage: Stage,
	slot: number,
	share: number,
	box: { x: number; y: number; w: number; h: number },
	wait: number,
	called: boolean,
	ms: number
) => {
	const { x, y, w, h } = box;
	const info = stage.teams[0][slot];
	const big = w > 80;
	const k = w / LAYOUT.card.size;
	ctx.save();
	roundRect(ctx, x, y, w, h, 6.7 * (big ? 1.5 : 1));
	ctx.fillStyle = 'rgb(20 34 88 / 0.62)';
	ctx.fill();
	ctx.lineWidth = called ? 2.4 : 1.1;
	ctx.strokeStyle = called ? '#ffffff' : 'rgb(74 104 176 / 0.75)';
	ctx.stroke();
	ctx.clip();
	const sprite = stage.sprite(benchForm(info.formId, lastFormAt(stage.script, 0, slot, ms)), 'card', 0, slot);
	if (sprite) {
		const size = 40 * (big ? 1.75 : 1);
		const fit = size / Math.max(sprite.w, sprite.h, 0.62);
		stamp(ctx, sprite.image, x + w / 2, y + (big ? 58 : 29.5), sprite.w * fit, sprite.h * fit);
	}
	if (wait > 0) {
		ctx.beginPath();
		ctx.moveTo(x + w / 2, y + h / 2);
		ctx.arc(x + w / 2, y + h / 2, w, -Math.PI / 2 + Math.PI * 2 * (1 - wait), Math.PI * 1.5);
		ctx.closePath();
		ctx.fillStyle = 'rgb(176 194 236 / 0.52)';
		ctx.fill();
	}
	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	const cp = String(info.cp);
	const size = big ? 15 : 11.7;
	ctx.font = font(stage, size, 400);
	const wide = ctx.measureText(cp).width;
	ctx.font = font(stage, size * 0.62, 400);
	const mark = ctx.measureText(stage.text.cp).width;
	const left = big ? x + (w - wide - mark - 2) / 2 : x + 46.8 - wide - mark - 1.5;
	const base = y + (big ? 19 : 14.6);
	ctx.fillStyle = 'rgb(255 255 255 / 0.95)';
	ctx.fillText(stage.text.cp, left, base - size * 0.33);
	ctx.font = font(stage, size, 400);
	ctx.fillText(cp, left + mark + 1.5, base);
	if (big) {
		ctx.textAlign = 'center';
		fitSize(ctx, stage, info.name, 12.5, 9, w - 10);
		ctx.fillText(fitText(ctx, info.name, w - 10), x + w / 2, y + h - 24);
	}
	const bar = 41.7 * k * (big ? 0.95 : 1);
	const line = y + h - (big ? 13 : 7.7);
	ctx.fillStyle = 'rgb(12 20 52 / 0.7)';
	ctx.fillRect(x + (w - bar) / 2, line, bar, big ? 4 : 2.7);
	ctx.fillStyle = share > 0.5 ? '#6ad4b0' : hpColor(share);
	ctx.fillRect(x + (w - bar) / 2, line, bar * share, big ? 4 : 2.7);
	ctx.restore();
};

const drawPanel = (ctx: Ctx, h: number) => {
	const { x, w, up } = LAYOUT.prompt;
	roundRect(ctx, x, h - up, w, up + 30, 13);
	ctx.fillStyle = 'rgb(12 16 30 / 0.62)';
	ctx.fill();
};
const drawTitle = (ctx: Ctx, stage: Stage, text: string, h: number, up: number) => {
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = '#ffffff';
	const size = fitSize(ctx, stage, text, 14.4, 13, LAYOUT.prompt.w - 40);
	const lines = wrapText(ctx, text, LAYOUT.prompt.w - 40);
	lines.forEach((line, i) => ctx.fillText(line, STAGE_W / 2, h - up + (i - (lines.length - 1) / 2) * size * 1.3));
};

/** How far what the player is asked has appeared. */
const appeared = (ask: { open: number } | undefined, ms: number) => (ask ? clamp01((ms - ask.open) / SETTLE_MS) : 1);

/** The move that is coming, and then the Protect Shield to use, or the news that there is none left. */
const drawDefence = (ctx: Ctx, stage: Stage, attack: string, shields: number, h: number, ms: number) => {
	const { shield, notNow } = LAYOUT;
	const { ask, shielding } = stage.player ?? {};
	drawPanel(ctx, h);
	if (!ask || ms < ask.open) {
		drawTitle(ctx, stage, attack, h, 186);
		if (shields === 0) drawTitle(ctx, stage, stage.text.noShields, h, 146);
		return;
	}
	const all = ctx.globalAlpha;
	const before = all * appeared(ask, ms);
	ctx.globalAlpha = before;
	drawTitle(ctx, stage, shielding ? stage.text.shieldUp : stage.text.useShield, h, 234);
	const y = h - shield.up;
	const chosen = shielding === undefined ? 1 : shielding ? 1.08 + (stage.calm ? 0 : 0.04 * Math.sin(ms / 70)) : 0.9;
	if (shielding === false) ctx.globalAlpha = before * 0.35;
	if (shielding) glow(ctx, shield.x, y, 90, '#e58bff', 0.8);
	stamp(ctx, stage.art.shield, shield.x, y, shield.w * chosen, shield.h * chosen);
	ctx.globalAlpha = before * (shielding === undefined ? 1 : 0.35);
	const count = `x${shields}`;
	ctx.font = font(stage, 20);
	const w = ctx.measureText(count).width + 22;
	roundRect(ctx, 247.7 - w / 2, h - 188 - 13.5, w, 27, 13.5);
	ctx.fillStyle = 'rgb(16 18 30 / 0.92)';
	ctx.fill();
	ctx.fillStyle = '#ffffff';
	ctx.fillText(count, 247.7, h - 187);
	ctx.globalAlpha = before * (shielding ? 0.35 : 1);
	fitSize(ctx, stage, stage.text.notNow, 15, 11, 300);
	ctx.fillText(stage.text.notNow, STAGE_W / 2, h - notNow.up);
	ctx.globalAlpha = all;
};

/** Where the cards of the ones that can come in for the one that fainted are. */
export const nextBox = (i: number, count: number, h: number) => {
	const { gap, up, w, h: tall } = LAYOUT.next;
	return { x: STAGE_W / 2 + (i - (count - 1) / 2) * gap - w / 2, y: h - up, w, h: tall };
};

/* ---- in the middle --------------------------------------------------------------------------------------------------- */

const shout = (
	ctx: Ctx,
	stage: Stage,
	text: string,
	y: number,
	size: number,
	color: string,
	scale: number,
	a: number
) => {
	if (a <= 0) return;
	ctx.save();
	ctx.globalAlpha *= a;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const k = fitSize(ctx, stage, text, size, 18, STAGE_W - 40, 900);
	ctx.translate(STAGE_W / 2, y);
	ctx.scale(scale, scale);
	outlined(ctx, text, 0, 0, color, Math.max(4, k * 0.13));
	ctx.restore();
};

/** Three, two, one, go. */
const drawCount = (ctx: Ctx, stage: Stage, ms: number, h: number) => {
	const t = ms - COME_OUT_MS;
	if (t < 0) return;
	const step = COUNTDOWN_MS / 3;
	if (t < COUNTDOWN_MS) {
		const n = Math.floor(t / step);
		const life = (t - n * step) / step;
		const scale = stage.calm ? 1 : 1.5 - 0.5 * easeOut(clamp01(life * 3));
		shout(ctx, stage, String(3 - n), h * 0.44, 96, '#ffffff', scale, 1 - easeIn(clamp01((life - 0.6) / 0.4)));
	} else {
		const life = (ms - INTRO_MS) / 750;
		shout(
			ctx,
			stage,
			stage.text.go,
			h * 0.44,
			84,
			'#ffffff',
			1 + 0.25 * easeOut(clamp01(life)),
			1 - easeIn(clamp01(life))
		);
	}
};

/** How long before it is thrown a move is all charged, and how long after it is called it begins to: two seconds in between. */
const CHARGED_MS = 800;
const CHARGE_FROM_MS = 200;

/** The player's own move being charged. In the game they swipe for it; here the bar fills by itself, always to 100%. */
const drawCharge = (ctx: Ctx, stage: Stage, scene: StageHit, ms: number, h: number) => {
	const { type, moveId, after } = scene.entry;
	const color = typeColor(type);
	const t = ms - scene.start;
	const left = scene.thrown - ms;
	const share = clamp01((t - CHARGE_FROM_MS) / (scene.thrown - scene.start - CHARGED_MS - CHARGE_FROM_MS));
	const since = CHARGED_MS - left;
	const bright = mix(color, '#ffffff', 0.55);

	const { up, disc: size, x, w, h: tall, text } = LAYOUT.charge;
	const y = h - up;
	const all = ctx.globalAlpha;
	ctx.globalAlpha = all * Math.min(clamp01(t / 200), clamp01(left / 200));
	roundRect(ctx, x, y - tall / 2, w, tall, tall / 2);
	ctx.fillStyle = 'rgb(16 22 50 / 0.78)';
	ctx.fill();
	ctx.save();
	ctx.clip();
	ctx.fillStyle = color;
	// from under the disc, so that the first percent is seen already
	ctx.fillRect(x, y - tall / 2, size + (w - size) * share, tall);
	ctx.restore();
	roundRect(ctx, x, y - tall / 2, w, tall, tall / 2);
	ctx.lineWidth = 2;
	ctx.strokeStyle = '#ffffff';
	ctx.stroke();
	litDisc(ctx, type, { x, y }, size);
	stampType(ctx, stage, type, 'white', { x, y }, size * 1.03, 1);
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const percent = stage.text.percent(Math.floor(share * 100) / 100);
	fitSize(ctx, stage, percent, 25, 16, 76, 900);
	outlined(ctx, percent, text, y + 1, '#ffffff', 3.4);
	ctx.globalAlpha = all;

	const { pressed: press } = stage.player ?? {};
	const { charged } = pokemonOf(stage, 0, after[0]);
	// a press just before the scene begins is still seen to its end
	if (press && charged[press.slot]?.name === stage.moveName(moveId)) {
		const { x: middle, raised } = movePlaces(charged)[press.slot];
		drawPress(ctx, type, { x: middle, y: h - raised - LAYOUT.move.up }, (ms - press.at) / PRESS_MS);
	}
	const start = Math.min(clamp01(t / 160), clamp01((left - CHARGED_MS) / 160));
	shout(ctx, stage, stage.text.ready, h * 0.335, 34, '#ffffff', 1, start);
	const end = Math.min(clamp01(since / 160), clamp01(left / 120));
	const pop = stage.calm ? 1 : 1.35 - 0.35 * easeOut(clamp01(since / 260));
	shout(ctx, stage, stage.text.excellent, h * 0.335, 40, bright, pop, end);
};
/** Above the menu that comes after a battle. */
const drawResult = (ctx: Ctx, stage: Stage, h: number, ms: number, inset: number) => {
	const since = ms - stage.script.result;
	if (since <= 0) return;
	const t = clamp01(since / 420);
	ctx.fillStyle = `rgb(10 18 48 / ${0.34 * easeOut(t)})`;
	ctx.fillRect(0, 0, STAGE_W, h);
	shout(ctx, stage, stage.text.result, inset + 164, 46, '#ffffff', stage.calm ? 1 : 1.3 - 0.3 * easeOut(t), easeOut(t));
	if (stage.winner === null || !stage.cheer) return;
	const colors = ['#ffd84a', '#ffffff', '#1fffbc', '#ff8fb8'];
	const fall = since / 2200;
	for (let i = 0; i < 46; i++) {
		const y = -30 + (fall * (0.75 + noise(i, 61) * 0.6) - noise(i, 62) * 0.35) * (h + 60);
		if (y < -20) continue;
		ctx.save();
		ctx.translate(noise(i, 63) * STAGE_W + Math.sin(fall * 9 + i) * 14, y);
		ctx.rotate(fall * 12 * (noise(i, 64) - 0.5) + i);
		ctx.fillStyle = colors[i % colors.length];
		ctx.fillRect(-3.5, -2, 7, 4 * Math.abs(Math.sin(fall * 15 + i)) + 1);
		ctx.restore();
	}
};

/** Everything there is over the field at a moment. Which parts there are depends on the scene, as in the game. */
export const drawHud = (
	ctx: Ctx,
	stage: Stage,
	screen: Screen,
	states: readonly [SideState, SideState],
	ms: number
) => {
	const { log, script, player } = stage;
	const { height: h, inset } = screen;
	const scene = sceneAt(script, ms);
	const charging = scene !== undefined && ms >= scene.prepared && ms < scene.thrown;
	// the beat before the opponent's move: the buttons go, for nothing can be done now
	const ready = scene && ms < scene.prepared ? 1 - clamp01((ms - scene.start) / 260) : 1;
	const mine = charging && scene.entry.actor === 0;
	const theirs = charging && scene.entry.actor === 1;
	const replacing = player?.ask?.kind === 'replace';
	const over = ms >= script.result;
	const called = scene ? scene.back - CALL_MS : 0;
	const callable = !scene || ms >= called || ms < scene.prepared;

	if (!theirs && !replacing) {
		for (const side of [0, 1] as const) {
			drawPlate(ctx, stage, side, states[side], log.start[side], inset);
		}
	}
	if (player && !mine) drawRun(ctx, stage, inset);

	const hps = (slot: number) => clamp01(states[0].team[slot] / log.start[0].team[slot]);
	const size = log.start[0].team.length;
	ctx.globalAlpha = ready;
	if (!charging && !replacing && !over && size > 1) {
		const wait = switchWaitAt(script, 0, ms);
		matesOf(size, states[0].slot).forEach((slot, i) => {
			const { x, size: s, up } = LAYOUT.card;
			if (hps(slot) > 0) {
				drawCard(ctx, stage, slot, hps(slot), { x, y: h - up[i], w: s, h: s }, wait, player?.called === slot, ms);
			}
		});
	}
	if (callable && !replacing && !over) {
		ctx.globalAlpha *= scene && ms >= called ? clamp01((ms - called) / 200) : 1;
		const charged = chargedOf(stage, 0, states[0]);
		const against = stage.typesOf(states[1].formId, 1, states[1].slot);
		const places = movePlaces(charged);
		const dark = 170 + Math.max(0, ...places.map(({ raised }) => raised));
		const shade = ctx.createLinearGradient(0, h - dark, 0, h);
		shade.addColorStop(0, 'rgb(20 27 50 / 0)');
		shade.addColorStop(1, 'rgb(20 27 50 / 0.72)');
		ctx.fillStyle = shade;
		ctx.fillRect(0, h - dark, STAGE_W, dark);
		const { pressed: press } = player ?? {};
		charged.forEach((move, i) => {
			const all = ctx.globalAlpha;
			// the one that was pressed is the one that is coming
			if (press?.waiting && press.slot !== i) ctx.globalAlpha = all * 0.45;
			const mine = press?.slot === i ? press : undefined;
			const { x, raised } = places[i];
			drawMove(ctx, stage, move, states[0].energy, stage.effect(move.type, against), x, h - raised, ms, mine);
			ctx.globalAlpha = all;
		});
	}

	ctx.globalAlpha = 1;

	drawSaid(ctx, stage, ms, inset);
	if (!replacing) drawStats(ctx, stage, ms, h);
	if (mine) drawCharge(ctx, stage, scene, ms, h);
	if (theirs) {
		const { actor, after, moveId } = scene.entry;
		const attack = stage.unannounced
			? stage.text.incoming
			: stage.text.using(pokemonOf(stage, actor, after[actor]).name, stage.moveName(moveId));
		drawDefence(ctx, stage, attack, states[0].shields, h, ms);
		if (player?.ask) drawRing(ctx, stage, player.ask.until - ms, player.ask.until - scene.prepared, inset);
	}
	if (replacing) {
		const { ask } = player;
		drawPanel(ctx, h);
		const all = ctx.globalAlpha;
		ctx.globalAlpha = all * appeared(ask, ms);
		drawTitle(ctx, stage, stage.text.next, h, 244);
		const mates = matesOf(size, states[0].slot).filter((slot) => hps(slot) > 0);
		mates.forEach((slot, i) => {
			drawCard(ctx, stage, slot, hps(slot), nextBox(i, mates.length, h), 0, player.called === slot, ms);
		});
		ctx.globalAlpha = all;
		if (ask) drawRing(ctx, stage, ask.until - ms, 12000, inset);
	}
	drawCount(ctx, stage, ms, h);
	drawResult(ctx, stage, h, ms, inset);
};
