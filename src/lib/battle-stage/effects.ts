import { alpha, bump, clamp01, type Ctx, easeIn, easeOut, glow, lerp, mix, noise, type Point } from './paint';

/**
 * What an attack looks like, by its type. Each drawing is a function of how far along it is, with everything scattered taken from
 * `noise`: the same moment always gives the same picture.
 */

export interface Attack {
	type: string;
	color: string;
	from: Point;
	to: Point;
	/** Bigger towards the camera: the size of the near and of the far end. */
	fromScale: number;
	toScale: number;
	seed: number;
}

type Style = 'beam' | 'stream' | 'bolt' | 'orb' | 'rings' | 'strike' | 'rocks' | 'slash';

const STYLES: Record<string, Style> = {
	water: 'beam',
	ice: 'beam',
	dragon: 'beam',
	fire: 'stream',
	grass: 'stream',
	bug: 'stream',
	poison: 'stream',
	fairy: 'stream',
	electric: 'bolt',
	ghost: 'orb',
	dark: 'orb',
	psychic: 'rings',
	normal: 'strike',
	fighting: 'strike',
	steel: 'strike',
	rock: 'rocks',
	ground: 'rocks',
	flying: 'slash',
};

export const attackStyle = (type: string): Style => STYLES[type] ?? 'orb';

const along = (a: Attack, t: number, bend = 0): Point & { s: number } => {
	const nx = -(a.to.y - a.from.y);
	const ny = a.to.x - a.from.x;
	const k = bend * bump(t);
	return {
		x: lerp(a.from.x, a.to.x, t) + nx * k,
		y: lerp(a.from.y, a.to.y, t) + ny * k,
		s: lerp(a.fromScale, a.toScale, t),
	};
};

/** One bit of the attack in its type's own shape: a leaf, a star, a shard, a bubble, or plain light. */
export const bit = (
	ctx: Ctx,
	type: string,
	color: string,
	x: number,
	y: number,
	r: number,
	turn: number,
	opacity = 1
) => {
	if (r <= 0.3 || opacity <= 0) return;
	glow(ctx, x, y, r * 2, color, opacity * 0.8);
	ctx.save();
	ctx.globalAlpha *= opacity;
	ctx.translate(x, y);
	ctx.rotate(turn);
	ctx.fillStyle = mix(color, '#ffffff', 0.45);
	ctx.beginPath();
	switch (type) {
		case 'grass':
		case 'bug':
			ctx.moveTo(-r, 0);
			ctx.quadraticCurveTo(0, -r * 0.95, r, 0);
			ctx.quadraticCurveTo(0, r * 0.95, -r, 0);
			ctx.fill();
			break;
		case 'fairy':
		case 'psychic':
			for (let i = 0; i < 8; i++) {
				const k = i % 2 ? r * 0.36 : r * 1.1;
				ctx.lineTo(Math.cos((i * Math.PI) / 4) * k, Math.sin((i * Math.PI) / 4) * k);
			}
			ctx.closePath();
			ctx.fill();
			break;
		case 'ice':
		case 'steel':
			ctx.moveTo(0, -r * 1.2);
			ctx.lineTo(r * 0.55, 0);
			ctx.lineTo(0, r * 1.2);
			ctx.lineTo(-r * 0.55, 0);
			ctx.closePath();
			ctx.fill();
			break;
		case 'rock':
		case 'ground':
			for (let i = 0; i < 7; i++) {
				const k = r * (0.75 + noise(i, 31) * 0.4);
				ctx.lineTo(Math.cos((i * Math.PI * 2) / 7) * k, Math.sin((i * Math.PI * 2) / 7) * k);
			}
			ctx.closePath();
			ctx.fillStyle = mix(color, '#3a2a18', 0.35);
			ctx.fill();
			ctx.lineWidth = Math.max(1, r * 0.14);
			ctx.strokeStyle = mix(color, '#ffffff', 0.35);
			ctx.stroke();
			break;
		case 'poison':
		case 'water':
			ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
			ctx.globalAlpha *= 0.75;
			ctx.fill();
			ctx.fillStyle = 'rgb(255 255 255 / 0.9)';
			ctx.beginPath();
			ctx.arc(-r * 0.28, -r * 0.3, r * 0.2, 0, Math.PI * 2);
			ctx.fill();
			break;
		default:
			ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
			ctx.fill();
	}
	ctx.restore();
};

/** The attacker gathering its Charged Move: light pulled in from all around. It is there at 1, and can be held. */
export const drawGather = (ctx: Ctx, a: Attack, time: number) => {
	const t = clamp01(time);
	const { x, y } = a.from;
	const s = a.fromScale;
	ctx.save();
	ctx.globalCompositeOperation = 'lighter';
	glow(ctx, x, y, 118 * s * (0.6 + 0.4 * t), a.color, 0.55 * clamp01(t * 3));
	glow(ctx, x, y, 46 * s * easeOut(t), a.color, 0.9 * t);
	ctx.restore();
	for (let i = 0; i < 26; i++) {
		// each comes in on its own beat, again and again until the throw
		const life = (time * 2.4 + noise(i, a.seed)) % 1;
		const angle = noise(i, a.seed + 1) * Math.PI * 2 + life * 1.4;
		const r = (1 - easeIn(life)) * (92 + noise(i, a.seed + 2) * 44) * s;
		bit(
			ctx,
			a.type,
			a.color,
			x + Math.cos(angle) * r,
			y + Math.sin(angle) * r * 0.8,
			(3 + noise(i, a.seed + 3) * 5) * s,
			angle * 2,
			clamp01(t * 6) * bump(life)
		);
	}
};

const drawBeam = (ctx: Ctx, a: Attack, q: number) => {
	const head = easeOut(clamp01(q));
	const tail = easeIn(clamp01((q - 1.25) / 0.9));
	if (tail >= 1) return;
	const start = along(a, tail);
	const end = along(a, head);
	const ripple = 1 + 0.16 * Math.sin(q * 34);
	const nx = -(end.y - start.y);
	const ny = end.x - start.x;
	const len = Math.hypot(nx, ny) || 1;
	const strip = (w: number, fill: string) => {
		const p = (at: Point & { s: number }, k: number) => ({
			x: at.x + (nx / len) * w * at.s * k * ripple,
			y: at.y + (ny / len) * w * at.s * k * ripple,
		});
		const [l0, l1, r1, r0] = [p(start, 1), p(end, 1), p(end, -1), p(start, -1)];
		ctx.beginPath();
		ctx.moveTo(l0.x, l0.y);
		ctx.lineTo(l1.x, l1.y);
		ctx.lineTo(r1.x, r1.y);
		ctx.lineTo(r0.x, r0.y);
		ctx.closePath();
		ctx.fillStyle = fill;
		ctx.fill();
		for (const e of [start, end]) {
			ctx.beginPath();
			ctx.arc(e.x, e.y, w * e.s * ripple, 0, Math.PI * 2);
			ctx.fill();
		}
	};
	ctx.save();
	ctx.globalAlpha *= 1 - tail * 0.6;
	strip(25, alpha(a.color, 0.4));
	strip(17, mix(a.color, '#ffffff', 0.25));
	strip(8, '#ffffff');
	ctx.restore();
	for (let i = 0; i < 18; i++) {
		const t = (noise(i, a.seed) + q * 0.9) % 1;
		if (t > head || t < tail) continue;
		const at = along(a, t);
		const off = Math.sin(t * 16 + i) * 27 * at.s;
		bit(
			ctx,
			a.type,
			a.color,
			at.x + (nx / len) * off,
			at.y + (ny / len) * off,
			(4 + noise(i, 5) * 5) * at.s,
			i + q * 5
		);
	}
};

const drawStream = (ctx: Ctx, a: Attack, q: number) => {
	for (let i = 0; i < 34; i++) {
		const t = q * 1.35 - i * 0.032;
		if (t <= 0 || t >= 1) continue;
		const at = along(a, t, (noise(i, a.seed) - 0.5) * 0.34);
		const fire = a.type === 'fire';
		const r = (fire ? 13 : 8) * (0.7 + noise(i, a.seed + 1) * 0.7) * at.s;
		if (fire) {
			glow(ctx, at.x, at.y, r * 2.6, i % 3 ? a.color : '#ff5a2a', 0.9);
			glow(ctx, at.x, at.y, r * 1.2, '#ffe28a', 0.95);
		} else {
			bit(ctx, a.type, a.color, at.x, at.y, r, q * 12 + i);
		}
	}
};

const drawBolt = (ctx: Ctx, a: Attack, q: number) => {
	const head = clamp01(q * 2.4);
	const fade = 1 - clamp01((q - 1.5) / 0.6);
	if (fade <= 0) return;
	// a new crackle several times a second
	const beat = Math.floor(q * 9);
	ctx.save();
	ctx.globalAlpha *= fade;
	ctx.lineJoin = 'round';
	for (let k = 0; k < 3; k++) {
		const points = Array.from({ length: 11 }, (_, i) => {
			const t = (i / 10) * head;
			const at = along(a, t);
			const jag = i === 0 || i === 10 ? 0 : 34 * at.s;
			return {
				x: at.x + (noise(i + beat * 13, a.seed + k) - 0.5) * 2 * jag,
				y: at.y + (noise(i + beat * 17, a.seed + k + 5) - 0.5) * 2 * jag,
			};
		});
		for (const [width, style] of [
			[k ? 7 : 13, alpha(a.color, 0.45)],
			[k ? 2 : 4.5, '#fffbe0'],
		] as const) {
			ctx.beginPath();
			points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
			ctx.lineWidth = width;
			ctx.strokeStyle = style;
			ctx.stroke();
		}
	}
	ctx.restore();
};

const drawOrb = (ctx: Ctx, a: Attack, q: number) => {
	if (q >= 1) return;
	for (let i = 7; i >= 0; i--) {
		const t = easeIn(clamp01(q - i * 0.05)) * 0.45 + clamp01(q - i * 0.05) * 0.55;
		if (t <= 0) continue;
		const at = along(a, t);
		glow(ctx, at.x, at.y, (54 - i * 5) * at.s, a.color, 1 - i * 0.12);
	}
	const at = along(a, easeIn(q) * 0.45 + q * 0.55);
	ctx.beginPath();
	ctx.arc(at.x, at.y, 19 * at.s, 0, Math.PI * 2);
	ctx.fillStyle = mix(a.color, '#0a0618', 0.72);
	ctx.fill();
	ctx.lineWidth = 3 * at.s;
	ctx.strokeStyle = mix(a.color, '#ffffff', 0.5);
	ctx.stroke();
};

const drawRings = (ctx: Ctx, a: Attack, q: number) => {
	const angle = Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x);
	for (let i = 0; i < 8; i++) {
		const t = q * 1.15 - i * 0.1;
		if (t <= 0 || t >= 1) continue;
		const at = along(a, t);
		ctx.save();
		ctx.translate(at.x, at.y);
		ctx.rotate(angle);
		ctx.beginPath();
		ctx.ellipse(0, 0, 11 * at.s, (20 + 13 * Math.sin(t * 9)) * at.s, 0, 0, Math.PI * 2);
		ctx.lineWidth = 9 * at.s;
		ctx.strokeStyle = alpha(a.color, 0.4);
		ctx.stroke();
		ctx.lineWidth = 3.5 * at.s;
		ctx.strokeStyle = mix(a.color, '#ffffff', 0.55);
		ctx.stroke();
		ctx.restore();
	}
};

const drawRocks = (ctx: Ctx, a: Attack, q: number) => {
	for (let i = 0; i < 11; i++) {
		const t = q * 1.25 - noise(i, a.seed) * 0.75;
		if (t <= 0 || t > 1) continue;
		const x = a.to.x + (noise(i, a.seed + 1) - 0.5) * 150 * a.toScale;
		const land = a.to.y + (20 + noise(i, a.seed + 2) * 46) * a.toScale;
		bit(
			ctx,
			a.type,
			a.color,
			x,
			lerp(land - 330, land, easeIn(t)),
			(13 + noise(i, a.seed + 3) * 15) * a.toScale,
			i + t * 4
		);
	}
};

const drawSlash = (ctx: Ctx, a: Attack, q: number) => {
	for (let i = 0; i < 4; i++) {
		const t = q * 1.3 - i * 0.16;
		if (t <= 0 || t >= 1.25) continue;
		const at = along(a, clamp01(t), i % 2 ? 0.16 : -0.16);
		const angle = Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x);
		ctx.save();
		ctx.globalAlpha *= 1 - clamp01((t - 1) / 0.25);
		ctx.translate(at.x, at.y);
		ctx.rotate(angle);
		ctx.beginPath();
		ctx.arc(-26 * at.s, 0, 44 * at.s, -1.05, 1.05);
		ctx.quadraticCurveTo(6 * at.s, 0, -4 * at.s, -38 * at.s);
		ctx.closePath();
		ctx.fillStyle = mix(a.color, '#ffffff', 0.6);
		ctx.fill();
		ctx.restore();
	}
};

const drawSpeed = (ctx: Ctx, a: Attack, q: number) => {
	if (q >= 1.1) return;
	ctx.save();
	ctx.lineCap = 'round';
	for (let i = 0; i < 12; i++) {
		const t = clamp01(q) * 0.95 - noise(i, a.seed) * 0.35;
		if (t <= 0) continue;
		const off = (noise(i, a.seed + 1) - 0.5) * 120;
		const p0 = along(a, Math.max(0, t - 0.2));
		const p1 = along(a, t);
		ctx.beginPath();
		ctx.moveTo(p0.x, p0.y + off * p0.s);
		ctx.lineTo(p1.x, p1.y + off * p1.s);
		ctx.lineWidth = 3.5 * p1.s;
		ctx.strokeStyle = alpha(mix(a.color, '#ffffff', 0.6), 0.75);
		ctx.stroke();
	}
	ctx.restore();
};

const THROWS: Record<Style, (ctx: Ctx, a: Attack, q: number) => void> = {
	beam: drawBeam,
	stream: drawStream,
	bolt: drawBolt,
	orb: drawOrb,
	rings: drawRings,
	rocks: drawRocks,
	slash: drawSlash,
	strike: drawSpeed,
};

/** The Charged Move on its way: `q` is 0 when it leaves and 1 when it hits (a beam stays on a little longer). */
export const drawThrow = (ctx: Ctx, a: Attack, q: number) => {
	if (q > 0 && q < 2.4) THROWS[attackStyle(a.type)](ctx, a, q);
};

/** Where it hits: a burst of light, a ring going out, and bits thrown around. `t` 0..1. */
export const drawBurst = (ctx: Ctx, a: Attack, t: number, size: number) => {
	if (t <= 0 || t >= 1) return;
	const { x, y } = a.to;
	const s = a.toScale * size;
	ctx.save();
	ctx.globalCompositeOperation = 'lighter';
	glow(ctx, x, y, 130 * s * easeOut(t), a.color, (1 - t) * 0.95);
	glow(ctx, x, y, 62 * s, '#ffffff', 1 - clamp01(t * 3));
	ctx.restore();
	ctx.beginPath();
	ctx.ellipse(x, y, 105 * s * easeOut(t), 82 * s * easeOut(t), 0, 0, Math.PI * 2);
	ctx.lineWidth = 11 * s * (1 - t);
	ctx.strokeStyle = alpha(mix(a.color, '#ffffff', 0.6), 1 - t);
	ctx.stroke();
	for (let i = 0; i < 24; i++) {
		const angle = noise(i, a.seed + 20) * Math.PI * 2;
		const far = (52 + noise(i, a.seed + 21) * 92) * s * easeOut(t);
		bit(
			ctx,
			a.type,
			a.color,
			x + Math.cos(angle) * far,
			y + Math.sin(angle) * far * 0.85 + 60 * s * t * t,
			(4 + noise(i, a.seed + 22) * 7) * s * (1 - t * 0.6),
			angle + t * 6,
			1 - easeIn(t)
		);
	}
};

/** A Fast Move: a few bits of its type flicked across, `t` 0 when it starts and 1 when it lands. */
export const drawFlick = (ctx: Ctx, a: Attack, t: number) => {
	for (let i = 0; i < 6; i++) {
		const at = t * 1.25 - i * 0.07;
		if (at <= 0.1 || at >= 1) continue;
		const p = along(a, at, (noise(i, a.seed) - 0.5) * 0.24);
		bit(ctx, a.type, a.color, p.x, p.y, (5 + noise(i, a.seed + 1) * 4) * p.s, at * 9 + i, 0.95);
	}
};

/** …and the small spark where it lands. `t` 0..1. */
export const drawSpark = (ctx: Ctx, a: Attack, t: number) => {
	if (t <= 0 || t >= 1) return;
	const x = a.to.x + (noise(1, a.seed) - 0.5) * 44 * a.toScale;
	const y = a.to.y + (noise(2, a.seed) - 0.5) * 44 * a.toScale;
	glow(ctx, x, y, 44 * a.toScale * easeOut(t), a.color, 1 - t);
	ctx.save();
	ctx.lineCap = 'round';
	ctx.strokeStyle = alpha(mix(a.color, '#ffffff', 0.7), 1 - t);
	ctx.lineWidth = 3.4 * a.toScale * (1 - t);
	for (let i = 0; i < 7; i++) {
		const angle = (i / 7) * Math.PI * 2 + a.seed;
		const r0 = 13 * a.toScale * easeOut(t);
		const r1 = 33 * a.toScale * easeOut(t);
		ctx.beginPath();
		ctx.moveTo(x + Math.cos(angle) * r0, y + Math.sin(angle) * r0);
		ctx.lineTo(x + Math.cos(angle) * r1, y + Math.sin(angle) * r1);
		ctx.stroke();
	}
	ctx.restore();
};
