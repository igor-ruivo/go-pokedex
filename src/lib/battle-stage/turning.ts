import { bit } from './effects';
import type { FormChange } from './forms';
import { bump, clamp01, type Ctx, easeIn, easeOut, glow, lerp, noise, type Point } from './paint';
import type { Sprite } from './stage';

/** How the changes of form look: what the Pokémon does while it changes, and what is seen around it. */

/** How a Pokémon stands, next to how it always does. */
export interface Pose {
	dx: number;
	dy: number;
	sx: number;
	sy: number;
	/** Leaning to a side, around its feet, in radians. */
	turn: number;
	opacity: number;
	/** How much of it is a white silhouette. */
	white: number;
}

/** What is known of the one that changes: where it is, how big, and the way to its opponent. */
interface Place {
	feet: Point;
	middle: Point;
	w: number;
	h: number;
	scale: number;
	dir: Point;
}

/** How far a change has come: `before` goes from 0 to 1 until the new form is there, and `after` from then on. */
const phases = ({ begin, at, end }: FormChange, ms: number) => ({
	before: clamp01((ms - begin) / (at - begin)),
	after: clamp01((ms - at) / (end - at)),
	done: ms >= at,
});
/** Swinging to a rest. */
const settle = (t: number, times: number) => Math.exp(-4.5 * t) * Math.cos(t * Math.PI * 2 * times);

/** The Pokémon itself. The pictures are of the form it was in and of the one it takes. */
export const poseTurning = (
	pose: Pose,
	change: FormChange,
	ms: number,
	{ scale, dir }: Place,
	from: Sprite | undefined,
	to: Sprite | undefined,
	calm: boolean
) => {
	const { before, after, done } = phases(change, ms);
	const gone = 1 - easeOut(clamp01(after * 1.7));
	if (calm) {
		pose.white = Math.max(pose.white, done ? gone : before);
		return;
	}
	switch (change.by) {
		case 'busted':
			// the head tips over, and swings there
			if (!done) break;
			pose.turn += dir.x * 0.17 * settle(after, 2.5);
			pose.sy *= 1 - 0.2 * settle(after, 3);
			pose.sx *= 1 + 0.1 * settle(after, 3);
			pose.white = Math.max(pose.white, 0.75 * (1 - clamp01(after * 5)));
			break;
		case 'shell':
			if (done) {
				const out = easeOut(clamp01(after * 2.2));
				const size = lerp(0.62, 1, out) + 0.16 * bump(clamp01(after * 2.2));
				pose.sx *= size;
				pose.sy *= size;
				pose.dy -= 16 * scale * bump(clamp01(after * 1.5));
				pose.white = Math.max(pose.white, 1 - clamp01(after * 3));
			} else {
				pose.dx += Math.sin(ms / 14) * 3.4 * scale * before ** 2;
				pose.dy += Math.cos(ms / 11) * 1.8 * scale * before ** 2;
				pose.white = Math.max(pose.white, easeIn(before) * 0.85);
			}
			break;
		case 'hungry':
		case 'full': {
			// once around itself
			const t = done ? clamp01(after * 2.4) : before;
			pose.sx *= Math.max(0.03, done ? Math.sin((t * Math.PI) / 2) : Math.cos((t * Math.PI) / 2));
			pose.dy -= 17 * scale * (done ? Math.cos((t * Math.PI) / 2) : Math.sin((t * Math.PI) / 2));
			if (done) pose.sy *= 1 + 0.07 * settle(clamp01(after * 1.3), 2);
			break;
		}
		case 'caught':
			// down it goes, and up again
			if (done) {
				const up = clamp01(after * 2.2);
				pose.sy *= lerp(0.52, 1, easeOut(up)) + 0.12 * bump(up);
				pose.dy -= 20 * scale * bump(up);
				pose.turn -= dir.x * 0.07 * settle(after, 2);
			} else {
				pose.sy *= 1 - 0.48 * easeIn(before);
				pose.sx *= 1 + 0.1 * easeIn(before);
				pose.turn += dir.x * 0.1 * before;
			}
			break;
		case 'spat': {
			const push = done ? 1 - easeOut(after) : -easeOut(before) * 0.6;
			pose.dx += dir.x * 24 * scale * push;
			pose.dy += dir.y * 12 * scale * push;
			pose.turn += dir.x * 0.16 * push;
			break;
		}
		default: {
			// a silhouette of light that takes the other shape
			if (!done) {
				pose.white = Math.max(pose.white, easeIn(before));
				pose.sx *= 1 - 0.08 * easeIn(before);
				pose.dy -= 7 * scale * easeOut(before);
				break;
			}
			const k = easeOut(clamp01(after * 2.2));
			if (from && to) {
				pose.sx *= lerp(from.w / to.w, 1, k);
				pose.sy *= lerp(from.h / to.h, 1, k);
			}
			const swing = 1 + 0.09 * settle(after, 1.6);
			pose.sx *= swing;
			pose.sy *= swing;
			pose.dy -= 7 * scale * (1 - k);
			pose.white = Math.max(pose.white, gone);
		}
	}
};

/** Bits thrown out all around, falling as they go. `t` 0..1. */
const scatter = (
	ctx: Ctx,
	{ x, y }: Point,
	t: number,
	{
		n,
		reach,
		size,
		type,
		color,
		seed,
		fall = 0.6,
		up = 0,
		from = 0,
	}: {
		n: number;
		reach: number;
		size: number;
		type: string;
		color: string;
		seed: number;
		/** How much they are pulled down, and how much of them goes up rather than all around. */
		fall?: number;
		up?: number;
		/** Where they begin, as a part of the way. */
		from?: number;
	}
) => {
	if (t <= 0 || t >= 1) return;
	for (let i = 0; i < n; i++) {
		const all = ((i + noise(i, seed)) / n) * Math.PI * 2;
		const angle = lerp(all, -Math.PI / 2 + (noise(i, seed + 1) - 0.5) * 2.2, up);
		const far = reach * (0.55 + noise(i, seed + 2) * 0.6) * lerp(from, 1, easeOut(t));
		const r = size * (0.55 + noise(i, seed + 3) * 0.75) * (1 - t * 0.5);
		const turn = noise(i, seed + 4) * 6 + t * 7 * (noise(i, seed + 5) - 0.5);
		bit(
			ctx,
			type,
			color,
			x + Math.cos(angle) * far,
			y + Math.sin(angle) * far + reach * fall * t * t,
			r,
			turn,
			1 - easeIn(t)
		);
	}
};
/** A ring of light that opens, lying on the ground when `flat`. */
const ring = (ctx: Ctx, { x, y }: Point, r: number, t: number, color: string, wide: number, flat = 1) => {
	if (t <= 0 || t >= 1) return;
	const before = ctx.globalAlpha;
	ctx.globalAlpha = before * (1 - t) ** 1.4;
	ctx.beginPath();
	ctx.ellipse(x, y, r * easeOut(t), r * flat * easeOut(t), 0, 0, Math.PI * 2);
	ctx.lineWidth = wide * (1 - t * 0.7);
	ctx.strokeStyle = color;
	ctx.stroke();
	ctx.globalAlpha = before;
};
/** Light that breaks out of a shell along its cracks. */
const cracks = (ctx: Ctx, { x, y }: Point, r: number, t: number, scale: number) => {
	ctx.save();
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (const [wide, color] of [
		[5.4, 'rgb(255 176 92 / 0.55)'],
		[2, 'rgb(255 250 226 / 0.98)'],
	] as const) {
		ctx.lineWidth = wide * scale * 0.8;
		ctx.strokeStyle = color;
		for (let i = 0; i < 7; i++) {
			const long = r * clamp01(t * 1.5 - noise(i, 91) * 0.35) * (0.75 + noise(i, 92) * 0.25);
			if (long <= 0) continue;
			const angle = ((i + noise(i, 93) * 0.6) / 7) * Math.PI * 2;
			ctx.beginPath();
			ctx.moveTo(x, y);
			for (let k = 1; k <= 4; k++) {
				const bend = angle + (noise(i * 7 + k, 94) - 0.5) * 0.85;
				ctx.lineTo(x + Math.cos(bend) * long * (k / 4), y + Math.sin(bend) * long * (k / 4));
			}
			ctx.stroke();
		}
	}
	ctx.restore();
};

/** What is seen around it: `over` it, or else behind. */
export const drawTurning = (ctx: Ctx, change: FormChange, ms: number, place: Place, over: boolean, calm: boolean) => {
	const { before, after, done } = phases(change, ms);
	const { feet, middle, w, h, scale } = place;
	const size = Math.max(w, h);
	const seed = 100 + (change.at % 53);
	if (calm) return;
	switch (change.by) {
		case 'busted': {
			if (!done) return;
			if (!over) {
				// what is under the cloth shows for a moment
				for (let i = 0; i < 9; i++) {
					const t = clamp01((after * 1.5 - noise(i, seed) * 0.35) / 0.9);
					if (t <= 0 || t >= 1) continue;
					ctx.beginPath();
					ctx.arc(
						middle.x + (noise(i, seed + 1) - 0.5) * w * 0.7 + Math.sin(t * 6 + i) * 5 * scale,
						middle.y - t * h * 0.8,
						(7 + noise(i, seed + 2) * 9) * scale * (0.5 + t * 0.7),
						0,
						Math.PI * 2
					);
					ctx.fillStyle = `rgb(48 34 84 / ${0.62 * bump(t)})`;
					ctx.fill();
				}
				return;
			}
			// dust at its feet, and shreds of the cloth
			for (let i = 0; i < 8; i++) {
				const side = i % 2 ? 1 : -1;
				const t = clamp01(after * 1.7);
				const x = feet.x + side * w * (0.2 + 0.42 * easeOut(t) * (0.5 + noise(i, seed + 3)));
				glow(
					ctx,
					x,
					feet.y - (4 + noise(i, seed + 4) * 14 * t) * scale,
					19 * scale * (0.5 + t),
					'#e9dcb4',
					0.6 * (1 - t)
				);
			}
			const t = clamp01(after * 1.15);
			if (t >= 1) return;
			ctx.save();
			for (let i = 0; i < 11; i++) {
				const angle = -Math.PI / 2 + (noise(i, seed + 5) - 0.5) * 2.6;
				const far = size * (0.35 + noise(i, seed + 6) * 0.45) * easeOut(t);
				const s = (3 + noise(i, seed + 7) * 4) * scale;
				ctx.save();
				ctx.translate(
					middle.x + Math.cos(angle) * far + Math.sin(t * 9 + i) * 4,
					middle.y + Math.sin(angle) * far + h * 0.75 * t * t
				);
				ctx.rotate(t * 9 * (noise(i, seed + 8) - 0.5) + i);
				ctx.globalAlpha *= 1 - easeIn(t);
				ctx.fillStyle = i % 4 === 0 ? '#3b3227' : '#f1e2ae';
				ctx.fillRect(
					-s,
					-s * 0.55 * Math.abs(Math.cos(t * 8 + i)) - 0.6,
					s * 2,
					s * 1.1 * Math.abs(Math.cos(t * 8 + i)) + 1.2
				);
				ctx.restore();
			}
			ctx.restore();
			return;
		}
		case 'shell':
			if (!done) {
				if (over) cracks(ctx, middle, Math.min(w, h) * 0.46, before, scale);
				else glow(ctx, middle.x, middle.y, size * (0.5 + 0.35 * before), '#ffb35c', 0.8 * before);
				return;
			}
			if (!over) {
				glow(ctx, middle.x, middle.y, size * (0.8 + 0.7 * after), '#ff9fb4', 0.95 * (1 - after));
				return;
			}
			scatter(ctx, middle, after, {
				n: 15,
				reach: size * 0.95,
				size: 15 * scale,
				from: 0.42,
				type: 'rock',
				color: '#a07f70',
				seed,
			});
			scatter(ctx, middle, clamp01(after * 1.25), {
				n: 12,
				reach: size * 0.8,
				size: 6 * scale,
				type: 'fairy',
				color: '#ffc2d0',
				seed: seed + 9,
				fall: 0,
			});
			ring(ctx, middle, size * 0.95, clamp01(after * 1.6), '#ffffff', 5 * scale);
			return;
		case 'hungry':
		case 'full': {
			const [color, type] = change.by === 'hungry' ? ['#7a4fb0', 'dark'] : ['#ffd84a', 'fairy'];
			if (!over) {
				glow(ctx, middle.x, middle.y, size * 0.85, color, 0.85 * (done ? 1 - after : before));
				return;
			}
			if (!done) return;
			scatter(ctx, middle, after, { n: 12, reach: size * 0.72, size: 8 * scale, type, color, seed, fall: 0.1 });
			ring(ctx, middle, size * 0.72, after, color, 4 * scale);
			return;
		}
		case 'caught': {
			const t = done ? after : 0;
			if (!over) {
				ring(
					ctx,
					{ x: feet.x, y: feet.y - 4 * scale },
					w * 0.72,
					done ? 0.45 + after * 0.55 : before * 0.45,
					'#d9f4ff',
					4 * scale,
					0.27
				);
				return;
			}
			if (!done) {
				scatter(ctx, feet, before, {
					n: 9,
					reach: w * 0.45,
					size: 5 * scale,
					type: 'water',
					color: '#68c6e8',
					seed,
					up: 1,
				});
				return;
			}
			glow(ctx, feet.x, feet.y - h * 0.12, w * 0.6, '#9fe3ff', 0.7 * (1 - clamp01(t * 2)));
			scatter(ctx, { x: feet.x, y: feet.y - h * 0.1 }, t, {
				n: 20,
				reach: h * 0.85,
				size: 8.5 * scale,
				type: 'water',
				color: '#68c6e8',
				seed: seed + 5,
				up: 1,
				fall: 1.15,
			});
			return;
		}
		case 'spat':
			return;
		default: {
			const gold = change.by === 'shield';
			const color = gold ? '#ffe08a' : '#cfdcff';
			if (!over) {
				glow(ctx, middle.x, middle.y, size * 0.8, color, 0.8 * (done ? 1 - after : before));
				return;
			}
			if (!done) return;
			ring(ctx, middle, size * 0.78, clamp01(after * 1.3), color, 5 * scale);
			scatter(ctx, middle, after, {
				n: 10,
				reach: size * 0.7,
				size: 6 * scale,
				type: 'steel',
				color,
				seed,
				fall: 0.15,
			});
			// a gleam that runs up the blade
			const t = clamp01(after * 1.9);
			if (change.by !== 'blade' || t >= 1) return;
			const y = lerp(feet.y - h * 0.05, feet.y - h * 1.02, easeOut(t));
			ctx.save();
			ctx.globalCompositeOperation = 'lighter';
			ctx.globalAlpha *= bump(t * 0.9 + 0.1);
			for (const [long, wide] of [
				[54, 4],
				[4, 30],
			]) {
				ctx.beginPath();
				ctx.moveTo(feet.x, y - long * scale);
				ctx.lineTo(feet.x + wide * scale, y);
				ctx.lineTo(feet.x, y + long * scale);
				ctx.lineTo(feet.x - wide * scale, y);
				ctx.closePath();
				ctx.fillStyle = '#ffffff';
				ctx.fill();
			}
			glow(ctx, feet.x, y, 34 * scale, '#e8efff', 0.9);
			ctx.restore();
		}
	}
};

/** What was in Cramorant's beak, on its way: `t` 0 as it leaves, 1 as it hits, and from there to 2 it bounces off. */
export const drawMissile = (
	ctx: Ctx,
	sprite: Sprite | undefined,
	color: string,
	from: Point,
	to: Point,
	sizes: readonly [number, number],
	t: number
) => {
	if (t < 0 || t >= 2) return;
	const way = to.x >= from.x ? 1 : -1;
	const at = (k: number): Point => ({ x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k) - bump(k) * 46 });
	const off = clamp01(t - 1);
	const { x, y } = at(clamp01(t));
	const size = lerp(sizes[0], sizes[1], clamp01(t));
	if (t < 1) {
		for (let i = 7; i > 0; i--) {
			const k = t - i * 0.045;
			if (k <= 0) continue;
			const p = at(k);
			bit(
				ctx,
				'water',
				color,
				p.x + (noise(i, 71) - 0.5) * size * 0.3,
				p.y + (noise(i, 72) - 0.5) * size * 0.3,
				size * 0.13 * (1 - i / 9),
				0,
				1 - i / 8
			);
		}
	}
	if (!sprite) {
		bit(ctx, 'water', color, x, y, size * 0.3, 0, 1 - off);
		return;
	}
	ctx.save();
	ctx.globalAlpha *= 1 - easeIn(off);
	ctx.translate(x - way * 58 * easeOut(off), y - bump(off * 0.9) * 40 + 46 * off * off);
	ctx.rotate(way * (t * 5.2 + off * 5));
	const k = size / Math.max(sprite.w, sprite.h);
	ctx.drawImage(sprite.image, (-sprite.w * k) / 2, (-sprite.h * k) / 2, sprite.w * k, sprite.h * k);
	ctx.restore();
};
