import type { SideState } from '../pvp-sim/battle';
import { type Attack, attackStyle, drawBurst, drawFlick, drawGather, drawSpark, drawThrow } from './effects';
import { firstForm, isReflex, missileOf } from './forms';
import { drawBar, drawDamage, drawHud } from './hud';
import { alpha, bump, clamp01, type Ctx, easeIn, easeOut, glow, lerp, noise, type Point } from './paint';
import {
	ATTACK,
	changeAt,
	COME_OUT_MS,
	FAINT_MS,
	fallAt,
	fastAt,
	type FastMoment,
	FLYOUT_MS,
	sceneAt,
	SHIELD_LEAD,
	sidesAt,
	type StageHit,
	swapAt,
} from './script';
import { STAGE_W } from './stadium';
import {
	pokemonOf,
	type Screen,
	type Side,
	type Sprite,
	type Stage,
	tookDecoy,
	typeColor,
	verdictOf,
	type View,
} from './stage';
import { drawMissile, drawTurning, type Pose, poseTurning } from './turning';

/**
 * One moment of the battle, drawn. The camera stands behind our Pokémon, big and near, with the other one across the field and its
 * trainer behind it. For a Charged Move it goes up to the one that charges it, and then to the one that takes it.
 */

/** The light of a Charged Move nobody knows yet. */
const HIDDEN = '#ffd873';
const SHIELD = '#e58bff';

/** The side of the square a Pokémon is drawn in, for each way it is seen. */
export const spriteSize = (h: number, view: View): number =>
	({
		back: Math.min(300, h * 0.352),
		front: Math.min(185, h * 0.217),
		close: Math.min(290, h * 0.34),
		card: 60,
		thrown: 150,
	})[view];

interface Spot {
	view: View;
	feet: Point;
	/** The middle of the body: what attacks leave from and go to. */
	middle: Point;
	w: number;
	h: number;
	hover: number;
	/** How big things are at this distance, and how big a whole picture is. */
	scale: number;
	size: number;
}

const NOBODY = { w: 0.7, h: 0.7, hover: 0, mid: 0 };

const spotOf = (view: View, h: number, sprite: Sprite | undefined, feet: Point, scale: number, near = 1): Spot => {
	const size = spriteSize(h, view) * near;
	const { w, h: tall, hover } = sprite ?? NOBODY;
	// so near, one that flies would be over everything
	const up = hover * size * (view === 'front' ? 1 : 0.4);
	// a big one is not all on the screen: what matters is what is seen of it
	const [left, right] = [Math.max(0, feet.x - (w * size) / 2), Math.min(STAGE_W, feet.x + (w * size) / 2)];
	return {
		view,
		feet,
		middle: { x: (left + right) / 2, y: feet.y - up - tall * size * 0.52 },
		w: w * size,
		h: tall * size,
		hover: up,
		scale,
		size,
	};
};

/**
 * Where the two stand on the field. A wide one in front of us pushes the other one, and their trainer, to the side, and stands so far to
 * the left that its upper part leaves the other one in sight. Where that would take too much of it off the screen, it is a little smaller.
 * One that changes its form does not move for it: it stands where the `first` one does.
 */
const fieldSpots = (h: number, sprites: ReadonlyArray<Sprite | undefined>, first: Sprite | undefined) => {
	const full = (first ?? NOBODY).w * spriteSize(h, 'back');
	const { reach = 0 } = first ?? {};
	const wide = clamp01((full / STAGE_W - 0.68) / 0.5);
	const clear = 214 + wide * 32;
	/** How near to the left edge its middle can be, as a share of its width. */
	const least = 0.14;
	const over = full * (reach - 0.5 + least);
	const near = over > clear ? Math.max(0.78, clear / over) : 1;
	const ours = full * near;
	const x = Math.min(108 + wide * 14, 372 - ours / 2, Math.max(clear - (reach - 0.5) * ours, ours * least));
	return {
		spots: [
			spotOf('back', h, sprites[0], { x, y: h * 0.835 }, 1.3, near),
			spotOf('front', h, sprites[1], { x: 256 + wide * 32, y: h * 0.545 }, 0.78),
		] as [Spot, Spot],
		trainer: { x: 352 + wide * 24, y: h * 0.489 },
	};
};

/** The camera goes nearer to the one that is hit. */
const closeSpot = (h: number, sprite: Sprite | undefined, hit: boolean) =>
	spotOf('close', h, sprite, { x: STAGE_W / 2, y: h * 0.82 }, 1.15, hit ? 1.05 : 1);

/** How long the step of a Fast Move takes, however long the move does. */
const STEP_MS = 420;

const breathe = (ms: number, side: Side): Pose => {
	const breath = Math.sin(ms / 420 + side * 1.9);
	return { dx: 0, dy: 0, sx: 1 - breath * 0.006, sy: 1 + breath * 0.011, turn: 0, opacity: 1, white: 0 };
};

/** When the ball opens, how long the Pokémon takes to grow out of it, and when it stops being all white. */
const OPEN = { at: 560, grow: 420, white: 880, fade: 420 };
/**
 * The same for a switch, where the one that was there goes back first. All of it takes the three turns the game gives a Pokémon that comes
 * out, but it is only seen: the switch still costs the one turn it does, and the battle goes on meanwhile. So the new one is there early,
 * before anything it does lands, and what is left is the light going out.
 */
const OPEN_QUICK = { at: 460, grow: 380, white: 840, fade: COME_OUT_MS - 840 };
/** The last time a side sent a Pokémon in, as time since then. When it is a switch, the one before it is still there until `leave`. */
const arrivalOf = (stage: Stage, side: Side, ms: number) => {
	const swap = swapAt(stage.script, side, ms);
	if (!swap) return { since: ms - side * 180, leave: 0, scene: 0, open: OPEN, bar: OPEN.white };
	const [since, leave, scene] = [ms - swap.start, swap.shown - swap.start, swap.start];
	return swap.entry.fainted
		? { since, leave, scene, open: OPEN, bar: OPEN.white }
		: { since, leave, scene, open: OPEN_QUICK, bar: OPEN_QUICK.at };
};

/** A Fast Move that is seen at a moment. */
type Seen = FastMoment & { hit: StageHit };

/** How a Pokémon stands on the field: breathing, stepping in to attack, thrown back by a hit, coming out of its ball or falling. */
const fieldPose = (
	stage: Stage,
	side: Side,
	ms: number,
	near: ReadonlyArray<Seen>,
	at: readonly [Spot, Spot]
): Pose => {
	const pose = breathe(ms, side);
	const { scale } = at[side];
	const other = at[side === 0 ? 1 : 0].middle;
	const me = at[side].middle;
	const len = Math.hypot(other.x - me.x, other.y - me.y) || 1;
	const dir = { x: (other.x - me.x) / len, y: (other.y - me.y) / len };

	const { since, leave, scene, open } = arrivalOf(stage, side, ms);
	const leaves = leave > 0 && since < leave;
	const size = leaves ? 1 - easeIn(clamp01(since / leave)) : easeOut(clamp01((since - open.at) / open.grow));
	pose.sx *= size;
	pose.sy *= size;
	pose.opacity = size > 0 ? 1 : 0;
	pose.white = leaves ? 1 : 1 - clamp01((since - open.white) / open.fade);

	for (const { hit, start, impact, now, weight, halted } of near) {
		// what happened to the one that stood there before is not this one's to feel
		if (impact <= scene) continue;
		if (hit.entry.actor === side) {
			if (isReflex(hit.entry)) continue;
			const step =
				now <= impact
					? easeIn(clamp01((now - impact) / STEP_MS + 1))
					: 1 - clamp01((now - impact) / Math.max(1, hit.end - impact));
			// a slow one is drawn back for first: it shows how long it still takes
			const slow = impact - start - STEP_MS;
			const drawn = slow > 300 && now < impact ? clamp01((now - start) / slow) * (1 - step) : 0;
			pose.dx += dir.x * (17 * step - 6 * drawn) * scale * weight;
			pose.dy += (dir.y * (17 * step - 6 * drawn) * scale - 4 * scale * bump(step)) * weight;
			pose.sy *= 1 - 0.03 * drawn * weight;
		} else if (!halted) {
			const t = (now - impact) / 240;
			if (t < 0 || t >= 1) continue;
			const push = (1 - easeOut(t)) * 7 * scale;
			pose.dx += dir.x * -push + (stage.calm ? 0 : Math.sin(t * 34) * 2.6 * scale * (1 - t));
			pose.dy += dir.y * -push * 0.4;
			if (!stage.calm) pose.white = Math.max(pose.white, (1 - t) * (side === 0 ? 0.22 : 0.4));
		}
	}

	const faint = fallAt(stage.script, side, ms);
	if (faint !== undefined) {
		const t = clamp01((ms - faint) / FAINT_MS);
		pose.white = Math.max(pose.white, clamp01(t * 2.4));
		const left = 1 - easeIn(clamp01((t - 0.25) / 0.75));
		pose.sx *= left;
		pose.sy *= left;
		pose.opacity = t < 1 ? 1 : 0;
	} else if (stage.winner === side && ms > stage.script.result) {
		const t = ms - stage.script.result;
		pose.dy -= Math.abs(Math.sin(t / 210)) * 15 * scale * (1 - clamp01(t / 1700));
	}
	return pose;
};

/** …and close up: gathering its move, throwing it, or being hit by one. */
const closePose = (stage: Stage, side: Side, hit: StageHit, ms: number): Pose => {
	const pose = breathe(ms, side);
	if (hit.entry.actor === side) {
		const gather = clamp01((ms - hit.start) / (hit.thrown - hit.start));
		const go = easeIn(clamp01((ms - hit.thrown) / ATTACK.arrive));
		const size = 1 + 0.05 * gather + 0.16 * go;
		pose.sx *= size;
		pose.sy *= size;
		pose.dy += 34 * go;
		if (!stage.calm && ms < hit.thrown) pose.dx += Math.sin(ms / 17) * 2 * gather ** 2;
		pose.white = stage.calm ? 0 : 0.22 * gather ** 2 * (0.5 + 0.5 * Math.sin(ms / 60)) + 0.4 * go;
		return pose;
	}
	const t = (ms - hit.impact) / 620;
	if (t >= 0 && t < 1) {
		const hard = hit.entry.shielded ? 0.25 : tookDecoy(hit) ? 0.6 : 1;
		pose.dy += (1 - easeOut(t)) * -10 * hard;
		pose.dx += stage.calm ? 0 : Math.sin(t * 38) * 13 * hard * (1 - t);
		if (!stage.calm && !hit.entry.shielded) pose.white = (1 - t) * 0.8;
	}
	return pose;
};

const drawPokemon = (ctx: Ctx, stage: Stage, side: Side, state: SideState, pose: Pose, spot: Spot, ms: number) => {
	const { feet, w: wide, h: tall, scale, view, size } = spot;
	const change = changeAt(stage.script, side, state.slot, ms);
	const place = { ...spot, dir: { x: side === 0 ? 1 : -1, y: side === 0 ? -0.6 : 0.6 } };
	if (change) {
		const [from, to] = [change.from, change.to].map((form) => stage.sprite(form, view, side, state.slot));
		poseTurning(pose, change, ms, place, from, to, stage.calm);
	}
	// what flies bobs up and down
	const hover = spot.hover * (1 + 0.12 * Math.sin(ms / 520 + side)) * pose.sy;
	const lift = clamp01((spot.hover * 0.6 - pose.dy) / 160);
	ctx.beginPath();
	ctx.ellipse(
		feet.x + pose.dx,
		feet.y - 3 * scale,
		wide * 0.42 * pose.sx * (1 - lift * 0.25),
		Math.max(wide * 0.1, 8 * scale) * pose.sx * (1 - lift * 0.25),
		0,
		0,
		Math.PI * 2
	);
	ctx.fillStyle = `rgb(12 20 60 / ${0.42 * pose.opacity * (1 - lift * 0.5)})`;
	ctx.fill();
	const sprite = stage.sprite(state.formId, view, side, state.slot);
	if (!sprite || pose.opacity <= 0 || pose.sx <= 0.01) return;

	if (change) drawTurning(ctx, change, ms, place, false, stage.calm);
	// all its forms stand on the same spot, whatever sticks out of them to a side
	const first = stage.sprite(firstForm(state.formId), view, side, state.slot);
	const x = feet.x + pose.dx + (first ? (sprite.mid - first.mid) * size : 0);
	const y = feet.y + pose.dy - hover;
	const shadow = pokemonOf(stage, side, state).shadow;
	// the purple fire of a Shadow Pokémon
	const fire = (from: number, to: number, size: number) => {
		for (let i = from; i < to; i++) {
			const life = (ms / 1300 + noise(i, 40 + side)) % 1;
			const fx = x + (noise(i, 41) - 0.5) * wide * 1.05 * pose.sx + Math.sin(life * 7 + i) * 5;
			glow(ctx, fx, y - tall * (0.02 + life * 1.02) * pose.sy, size * scale * (1 - life * 0.7), '#a24dff', bump(life));
		}
	};
	if (shadow) {
		glow(ctx, x, y - tall * 0.45 * pose.sy, Math.max(wide, tall) * 0.72 * pose.sx, '#8b3df0', 0.7);
		fire(0, 14, 24);
	}
	const w = wide * pose.sx;
	const h = tall * pose.sy;
	ctx.save();
	if (pose.turn !== 0) {
		ctx.translate(feet.x + pose.dx, y);
		ctx.rotate(pose.turn);
		ctx.translate(-feet.x - pose.dx, -y);
	}
	const before = ctx.globalAlpha;
	ctx.globalAlpha = before * pose.opacity;
	ctx.drawImage(sprite.image, x - w / 2, y - h, w, h);
	if (pose.white > 0.01) {
		ctx.globalAlpha = before * pose.opacity * Math.min(1, pose.white);
		ctx.drawImage(sprite.white, x - w / 2, y - h, w, h);
	}
	ctx.restore();
	if (change) drawTurning(ctx, change, ms, place, true, stage.calm);
	if (shadow) fire(14, 18, 15);
};

/** The Poké Ball that brings a Pokémon out, and the light it opens in. */
const drawEntrance = (ctx: Ctx, stage: Stage, side: Side, spot: Spot, ms: number) => {
	const { since, leave, open } = arrivalOf(stage, side, ms);
	const { middle, scale } = spot;
	const t = clamp01((since - leave) / (open.at - leave));
	const { ball } = stage.art;
	if (t > 0 && t < 1 && ball) {
		const from = side === 0 ? { x: -40, y: middle.y + 130 } : { x: STAGE_W + 10, y: middle.y - 20 };
		const r = 15 * scale;
		ctx.save();
		ctx.translate(lerp(from.x, middle.x, t), lerp(from.y, middle.y, t) - bump(t) * 80 * scale);
		ctx.rotate(t * 13 * (side === 0 ? 1 : -1));
		ctx.drawImage(ball, -r, -r, r * 2, r * 2);
		ctx.restore();
	}
	const light = (since - open.at) / 520;
	if (light > 0 && light < 1) glow(ctx, middle.x, middle.y, 165 * scale * easeOut(light), '#bfe3ff', 1 - light);
};

const drawTrainer = (ctx: Ctx, stage: Stage, at: Point, h: number) => {
	const { trainer } = stage.art;
	if (!trainer) return;
	const tall = h * 0.174;
	ctx.beginPath();
	ctx.ellipse(at.x, at.y - 2, 24, 5, 0, 0, Math.PI * 2);
	ctx.fillStyle = 'rgb(12 20 60 / 0.35)';
	ctx.fill();
	ctx.drawImage(trainer.image, at.x - (tall * trainer.ratio) / 2, at.y - tall, tall * trainer.ratio, tall);
};

/** The opponent charging a move: golden light rising around it. */
const drawAura = (ctx: Ctx, spot: Spot, ms: number, since: number, calm: boolean) => {
	const a = clamp01(since / 400);
	const { feet, h: tall } = spot;
	const w = Math.max(spot.w * 0.62, 54);
	ctx.save();
	ctx.globalCompositeOperation = 'lighter';
	glow(ctx, feet.x, feet.y - tall * 0.42, Math.max(tall, spot.w) * 0.78, HIDDEN, 0.42 * a);
	for (let i = 0; i < 22; i++) {
		const life = ((calm ? 0 : ms / 900) + noise(i, 81)) % 1;
		const angle = noise(i, 82) * Math.PI * 2;
		const x = feet.x + Math.cos(angle) * w * (1 + life * 0.12);
		const y = feet.y - 4 + Math.sin(angle) * w * 0.26 - life * 34;
		const long = 18 + noise(i, 83) * 44;
		const ray = ctx.createLinearGradient(0, y - long, 0, y);
		ray.addColorStop(0, alpha(HIDDEN, 0));
		ray.addColorStop(1, alpha('#fff0b8', 0.75 * a * bump(life * 0.8 + 0.2)));
		ctx.fillStyle = ray;
		ctx.fillRect(x - 1.2, y - long, 2.4, long);
	}
	ctx.beginPath();
	ctx.ellipse(feet.x, feet.y - 4, w, w * 0.26, 0, 0, Math.PI * 2);
	ctx.lineWidth = 3;
	ctx.strokeStyle = alpha('#ffe9a0', 0.7 * a);
	ctx.stroke();
	ctx.restore();
};

/** A Protect Shield close up: a wall of big cells between the camera and the Pokémon, which breaks as it takes the hit. */
const drawWall = (ctx: Ctx, h: number, t: number) => {
	const up = clamp01(t / SHIELD_LEAD);
	const after = clamp01((t - SHIELD_LEAD - 260) / 520);
	if (up <= 0 || after >= 1) return;
	const r = 71;
	const [cx, cy] = [STAGE_W * 0.62, h * 0.77];
	const light = clamp01(1 - Math.abs(t - SHIELD_LEAD) / 260);
	ctx.save();
	for (let col = -2; col <= 2; col++) {
		for (let row = -2; row <= 2; row++) {
			const x = cx + col * r * 1.5;
			const y = cy + (row + (col % 2 ? 0.5 : 0)) * r * Math.sqrt(3);
			const far = Math.hypot(x - cx, y - cy) / (r * 3.6);
			// it is a round shield: the corners stay open
			if (far > 0.96) continue;
			const pop = easeOut(clamp01(up * 2.1 - far));
			if (pop <= 0) continue;
			const apart = 1 + after * 0.5;
			const k = r * pop * (1 - after * 0.35);
			ctx.globalAlpha = (1 - easeIn(after)) * pop;
			ctx.beginPath();
			for (let i = 0; i < 6; i++) {
				const angle = (i * Math.PI) / 3;
				ctx.lineTo(cx + (x - cx) * apart + Math.cos(angle) * k, cy + (y - cy) * apart + Math.sin(angle) * k);
			}
			ctx.closePath();
			// pink above, blue below, and each cell a little like that itself
			const down = clamp01((y - (cy - r * 2.6)) / (r * 5));
			const shade = (t: number, a: number) => {
				const k = clamp01(down + t);
				return `rgb(${Math.round(lerp(255, 84, k))} ${Math.round(lerp(92, 176, k))} 255 / ${a})`;
			};
			const fill = ctx.createLinearGradient(0, y - r, 0, y + r);
			fill.addColorStop(0, shade(-0.12, 0.66));
			fill.addColorStop(0.5, 'rgb(226 168 255 / 0.44)');
			fill.addColorStop(1, shade(0.16, 0.66));
			ctx.fillStyle = fill;
			ctx.fill();
			if (light > 0) {
				ctx.fillStyle = `rgb(255 255 255 / ${0.5 * light * (1 - far)})`;
				ctx.fill();
			}
			ctx.lineWidth = 3.4;
			ctx.strokeStyle = `rgb(${Math.round(lerp(196, 70, down))} ${Math.round(lerp(120, 178, down))} 255 / 0.95)`;
			ctx.stroke();
		}
	}
	ctx.restore();
	glow(ctx, cx, cy, 260, SHIELD, 0.35 * light);
};

const fieldAttack = (hit: StageHit, at: readonly [Spot, Spot], index: number): Attack => {
	const { actor, type } = hit.entry;
	const other = actor === 0 ? 1 : 0;
	return {
		type,
		color: typeColor(type),
		from: at[actor].middle,
		to: at[other].middle,
		fromScale: at[actor].scale * (actor === 0 ? 0.8 : 1),
		toScale: at[other].scale,
		seed: index % 97,
	};
};

/** The light a Charged Move comes in with, seen from the one it is thrown at. `t` 0 when it is seen to come, 1 when it hits. */
const drawBeams = (ctx: Ctx, h: number, color: string, t: number, ms: number, calm: boolean) => {
	const a = clamp01(t * 1.6) * (1 - clamp01((t - 1.15) / 0.5));
	if (a <= 0) return;
	ctx.save();
	ctx.globalCompositeOperation = 'lighter';
	const beams = [
		[0.02, 0.12, 26],
		[0.36, 0.98, 30],
		[0.2, -0.1, 12],
		[0.62, 1.16, 14],
		[0.12, 0.3, 9],
	];
	beams.forEach(([from, to, wide], i) => {
		const sway = calm ? 0 : Math.sin(ms / 90 + i * 2) * 5;
		const [x0, x1] = [from * STAGE_W + sway, to * STAGE_W - sway];
		const down = h * clamp01(t * 1.8 - i * 0.1);
		for (const [w, fill] of [
			[wide * 2.4, alpha(color, 0.2 * a)],
			[wide, alpha('#ffe9b0', 0.34 * a)],
			[wide * 0.36, alpha('#ffffff', 0.62 * a)],
		] as const) {
			ctx.beginPath();
			ctx.moveTo(x0 - w * 0.35, -10);
			ctx.lineTo(x0 + w * 0.35, -10);
			ctx.lineTo(lerp(x0, x1, down / h) + w * 0.6, down);
			ctx.lineTo(lerp(x0, x1, down / h) - w * 0.6, down);
			ctx.closePath();
			ctx.fillStyle = fill;
			ctx.fill();
		}
	});
	ctx.restore();
};

/** Where a side's HP bar floats: over its head, but never under what is at the top of the screen. It follows a head that comes down. */
const barAt = (stage: Stage, side: Side, slot: number, spot: Spot, inset: number, ms: number): Point => {
	const change = changeAt(stage.script, side, slot, ms);
	const was = change && ms >= change.at ? stage.sprite(change.from, spot.view, side, slot) : undefined;
	const left = change ? 1 - easeOut(clamp01((ms - change.at) / (change.end - change.at))) : 0;
	const tall = was ? lerp(spot.h, was.h * spot.size, left) : spot.h;
	const top = spot.feet.y - spot.hover - tall;
	const x = spot.view === 'back' ? 78.7 : spot.view === 'front' ? spot.feet.x - 3 : STAGE_W / 2;
	return { x, y: Math.max(inset + 138, top - (spot.view === 'back' ? 3 : 9)) };
};

/** The last hit a side took that is still being told, and how it went. */
const saidOf = (stage: Stage, side: Side, ms: number) => {
	const since = swapAt(stage.script, side, ms)?.shown ?? 0;
	const hit = stage.script.hits.findLast(
		(h) => h.entry.actor !== side && h.impact <= ms && ms < h.impact + FLYOUT_MS && h.impact > since
	);
	return hit && { effect: verdictOf(stage, hit), blocked: hit.entry.shielded || tookDecoy(hit) };
};

/** Draws the battle at `ms` of its script. `ctx` is already scaled to stage units, the backgrounds are the park at that scale. */
export const drawStage = (ctx: Ctx, stage: Stage, screen: Screen, ms: number) => {
	const { log, script } = stage;
	const { height: h, inset, backgrounds } = screen;
	const states = sidesAt(script, log, ms);
	// what was lost stays a moment longer
	const earlier = sidesAt(script, log, ms - 480);
	const hpOf = (side: Side) => {
		const max = log.start[side].team[states[side].slot];
		const share = clamp01(states[side].hp / max);
		return { share, before: earlier[side].slot === states[side].slot ? clamp01(earlier[side].hp / max) : share };
	};
	const spriteOf = (side: Side, view: View) => stage.sprite(states[side].formId, view, side, states[side].slot);
	const scene = sceneAt(script, ms);

	// a Charged Move is seen close up: ours while it is charged, whoever throws it, and then who it hits
	let subject: Side | undefined;
	if (scene && ms >= scene.prepared && ms < scene.back) {
		const { actor } = scene.entry;
		if (ms >= scene.thrown + ATTACK.arrive) subject = actor === 0 ? 1 : 0;
		else if (ms >= scene.thrown || actor === 0) subject = actor;
	}

	ctx.save();
	if (scene && subject !== undefined) {
		const { type, actor, shielded } = scene.entry;
		const spot = closeSpot(h, spriteOf(subject, 'close'), subject !== actor);
		const color = typeColor(type);
		const index = script.hits.indexOf(scene) % 97;
		if (!stage.calm && ms >= scene.impact) {
			const force = clamp01(1 - (ms - scene.impact) / 460) * (shielded ? 3 : 10);
			ctx.translate(Math.sin(ms / 13) * force, Math.cos(ms / 17) * force);
		}
		ctx.drawImage(backgrounds.close, 0, 0, STAGE_W, h);
		const about = clamp01((ms - scene.start) / 700);
		// the air takes on the colour of the move
		glow(ctx, 20, h * 0.4, 190, color, 0.42 * about);
		glow(ctx, STAGE_W - 10, h * 0.34, 170, color, 0.36 * about);
		glow(ctx, STAGE_W * 0.3, h * 0.95, 200, color, 0.3 * about);

		if (subject === actor) {
			const from = spot.middle;
			const gather: Attack = { type, color, from, to: from, fromScale: 1.9, toScale: 1.9, seed: index };
			const held = scene.thrown - scene.start;
			if (ms < scene.thrown) drawGather(ctx, gather, (ms - scene.start) / Math.min(held, 2600));
			drawPokemon(ctx, stage, subject, states[subject], closePose(stage, subject, scene, ms), spot, ms);
			const q = (ms - scene.thrown) / ATTACK.arrive;
			// out of the picture, the way the other one is
			const to = { x: STAGE_W + 60, y: h * 0.2 };
			drawThrow(ctx, { ...gather, to: actor === 0 ? to : { x: -60, y: h * 0.95 }, toScale: actor === 0 ? 0.8 : 3 }, q);
			if (attackStyle(type) === 'rocks' && q > 0) drawBurst(ctx, { ...gather, to: spot.feet }, q, 0.9);
		} else {
			const coming = (ms - scene.thrown - ATTACK.arrive) / (ATTACK.hit - ATTACK.arrive);
			const haze = clamp01(coming * 1.5) * (1 - clamp01((ms - scene.impact) / 700));
			ctx.fillStyle = alpha(shielded ? '#c79bff' : color, 0.34 * haze);
			ctx.fillRect(0, 0, STAGE_W, h);
			drawPokemon(ctx, stage, subject, states[subject], closePose(stage, subject, scene, ms), spot, ms);
			drawBeams(ctx, h, color, coming, ms, stage.calm);
			const at = { type, color, seed: index, toScale: 1.7 };
			const attack: Attack = { ...at, from: { x: STAGE_W * 0.1, y: -60 }, to: spot.middle, fromScale: 1.1 };
			const flight = ATTACK.hit - ATTACK.arrive;
			drawThrow(ctx, attack, (ms - scene.impact) / (flight * 0.62) + 1);
			if (shielded) drawWall(ctx, h, ms - scene.impact + SHIELD_LEAD);
			drawBurst(ctx, attack, (ms - scene.impact) / 800, shielded ? 0.55 : 1);
			const over = barAt(stage, subject, states[subject].slot, spot, inset + 60, ms);
			drawBar(ctx, stage, over.x, over.y, hpOf(subject), saidOf(stage, subject, ms));
			drawDamage(ctx, stage, [scene], subject, spot, 0, ms);
		}
	} else {
		const first = stage.sprite(firstForm(states[0].formId), 'back', 0, states[0].slot);
		const { spots: at, trainer } = fieldSpots(h, [spriteOf(0, 'back'), spriteOf(1, 'front')], first);
		ctx.drawImage(backgrounds.field, 0, 0, STAGE_W, h);
		drawTrainer(ctx, stage, trainer, h);
		const near = script.hits.flatMap((hit): Array<Seen & { attack: Attack }> => {
			const back = isReflex(hit.entry) && ms >= hit.start && ms < hit.impact + 700;
			const seen = back
				? { start: hit.thrown, impact: hit.impact, now: ms, weight: 1, halted: false }
				: hit.entry.category === 'fast'
					? fastAt(hit, ms)
					: undefined;
			return seen ? [{ ...seen, hit, attack: fieldAttack(hit, at, script.hits.indexOf(hit)) }] : [];
		});
		const strike = (actor: Side) => {
			for (const { hit, attack, impact, now, weight, halted } of near) {
				if (hit.entry.actor !== actor || isReflex(hit.entry)) continue;
				ctx.globalAlpha = weight;
				if (halted || now < impact) drawFlick(ctx, attack, 1 + (now - impact) / STEP_MS);
				else drawSpark(ctx, attack, (now - impact) / 260);
				ctx.globalAlpha = 1;
			}
		};
		const stand = (side: Side) => {
			drawPokemon(ctx, stage, side, states[side], fieldPose(stage, side, ms, near, at), at[side], ms);
			drawEntrance(ctx, stage, side, at[side], ms);
			const faint = fallAt(script, side, ms);
			const t = faint === undefined ? 0 : (ms - faint - FAINT_MS * 0.55) / 500;
			if (t > 0 && t < 1) {
				const { middle, scale } = at[side];
				glow(ctx, middle.x, middle.y, 90 * scale * (1 - t), '#ff8a8a', 1 - t);
			}
		};
		stand(1);
		if (scene && ms >= scene.prepared && ms < scene.thrown) drawAura(ctx, at[1], ms, ms - scene.prepared, stage.calm);
		strike(0);
		stand(0);
		strike(1);
		for (const { hit, attack, start, impact } of near) {
			if (!isReflex(hit.entry)) continue;
			const { actor, moveId } = hit.entry;
			const { feet, h: tall, w: wide, hover, scale } = at[actor];
			const way = actor === 0 ? 1 : -1;
			const beak = { x: feet.x + way * wide * 0.2, y: feet.y - hover - tall * 0.84 };
			const prey = missileOf(moveId);
			const sprite = prey ? stage.sprite(prey, 'thrown', actor, states[actor].slot) : undefined;
			const sizes = [62 * scale, 62 * at[actor === 0 ? 1 : 0].scale] as const;
			drawBurst(ctx, attack, (ms - impact) / 700, 0.62);
			drawMissile(ctx, sprite, attack.color, beak, attack.to, sizes, (ms - start) / (impact - start));
		}
		for (const side of [1, 0] as const) {
			const { since, bar } = arrivalOf(stage, side, ms);
			const out = clamp01((since - bar) / 200);
			const gone = fallAt(script, side, ms) === undefined ? 1 : 1 - clamp01((ms - fallAt(script, side, ms)!) / 400);
			const shown = Math.min(out, gone, 1 - clamp01((ms - script.result) / 300));
			if (shown <= 0) continue;
			const { x, y } = barAt(stage, side, states[side].slot, at[side], inset, ms);
			ctx.globalAlpha = shown;
			drawBar(ctx, stage, x, y, hpOf(side), saidOf(stage, side, ms));
			drawDamage(ctx, stage, script.hits, side, at[side], swapAt(script, side, ms)?.shown ?? 0, ms);
			ctx.globalAlpha = 1;
		}
	}
	ctx.restore();

	if (scene && !stage.calm) {
		// from one camera to the next, and as the move lands
		const cut = [scene.thrown, scene.thrown + ATTACK.arrive, scene.back].map((at) => 1 - Math.abs(ms - at) / 90);
		const flash = Math.max(
			...cut.map((x) => x * 0.45),
			scene.entry.shielded ? 0 : ms < scene.impact ? 0 : 0.5 - (ms - scene.impact) / 420
		);
		if (flash > 0) {
			ctx.fillStyle = `rgb(235 243 255 / ${Math.min(0.6, flash)})`;
			ctx.fillRect(0, 0, STAGE_W, h);
		}
	}
	drawHud(ctx, stage, screen, states, ms);
};
