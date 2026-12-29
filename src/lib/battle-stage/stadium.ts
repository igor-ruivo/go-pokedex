import { alpha, clamp01, type Ctx, glow, lerp, makeCanvas, mix, noise, type Point } from './paint';

/**
 * Where battles take place: the park at night, as in the game, with the white lines of the court on its lawn. It never changes
 * during a battle, so it is painted once into a picture for each camera, and every frame only copies that.
 */

/** Everything on the stage is laid out on a screen this wide, that of the phone the measures were taken on; its height follows the
 * shape of the real one. */
export const STAGE_W = 393;

/** `field` stands behind our Pokémon; `close` looks up at one of them. */
export type Camera = 'field' | 'close';

/** The pictures the park is made of, from the game; it is painted without them until they are in. */
export interface ParkArt {
	park?: CanvasImageSource | undefined;
	clouds?: CanvasImageSource | undefined;
}

/** How far down the screen the horizon is. */
export const HORIZON = { field: 0.372, close: 0.56 } as const;

const SKY = ['#1c48a4', '#3767bf', '#6a97dc'] as const;
const LAWN = ['#2f55ac', '#3a5cb4', '#33509c', '#232f55'] as const;

const paintSky = (ctx: Ctx, h: number, camera: Camera, { clouds }: ParkArt) => {
	const horizon = h * HORIZON[camera];
	const sky = ctx.createLinearGradient(0, 0, 0, horizon);
	SKY.forEach((color, i) => sky.addColorStop(i / (SKY.length - 1), color));
	ctx.fillStyle = sky;
	ctx.fillRect(0, 0, STAGE_W, horizon + 2);
	for (let i = 0; i < 26; i++) {
		ctx.fillStyle = `rgb(255 255 255 / ${0.2 + noise(i, 3) * 0.6})`;
		const s = 0.7 + noise(i, 4) * 0.9;
		ctx.fillRect(noise(i, 1) * STAGE_W, noise(i, 2) * horizon * 0.6, s, s);
	}
	if (!clouds) return;
	ctx.save();
	// the clouds are grey: over the blue of the night they only lighten it
	ctx.globalCompositeOperation = 'soft-light';
	ctx.globalAlpha = 0.95;
	ctx.drawImage(clouds, -STAGE_W * 0.35, -horizon * 0.05, STAGE_W * 1.9, horizon * 1.02);
	ctx.globalCompositeOperation = 'screen';
	ctx.globalAlpha = 0.16;
	ctx.drawImage(clouds, -STAGE_W * 0.35, -horizon * 0.05, STAGE_W * 1.9, horizon * 1.02);
	ctx.restore();
};

/** The hills, the trees and the edge of the lawn: the park of the game, turned to night. */
const paintTrees = (ctx: Ctx, h: number, camera: Camera, scale: number, { park }: ParkArt) => {
	const horizon = h * HORIZON[camera];
	ctx.beginPath();
	ctx.moveTo(0, horizon + 4);
	for (let x = 0; x <= STAGE_W; x += 6) {
		const hill = Math.sin(x / 61 + 0.8) * 9 + Math.sin(x / 23 + 2) * 3.5 + Math.sin(x / 140) * 10;
		ctx.lineTo(x, horizon - h * 0.052 - hill);
	}
	ctx.lineTo(STAGE_W, horizon + 4);
	ctx.closePath();
	ctx.fillStyle = '#23459a';
	ctx.fill();
	if (!park) return;
	// its trees end a little above the middle of the picture; from there on it is only grass
	const [w, tall] = [STAGE_W * 1.24, h * 0.3];
	const [trees, c] = makeCanvas(w * scale, tall * scale);
	c.drawImage(park, 0, 20, 512, 250, 0, 0, trees.width, trees.height);
	c.globalCompositeOperation = 'source-atop';
	c.fillStyle = 'rgb(28 62 158 / 0.66)';
	c.fillRect(0, 0, trees.width, trees.height);
	// it fades into the lawn
	c.globalCompositeOperation = 'destination-out';
	const fade = c.createLinearGradient(0, trees.height * 0.56, 0, trees.height * 0.86);
	fade.addColorStop(0, 'rgb(0 0 0 / 0)');
	fade.addColorStop(1, '#000000');
	c.fillStyle = fade;
	c.fillRect(0, trees.height * 0.56, trees.width, trees.height);
	const x = (STAGE_W - w) / 2;
	ctx.drawImage(trees, x, horizon - tall * 0.58, w, tall);
	// the big ones, with lights wound around them
	const near =
		camera === 'field'
			? [
					[0.035, 34],
					[0.455, 41],
					[0.7, 24],
					[0.87, 62],
				]
			: [
					[0.02, 40],
					[0.13, 24],
					[0.8, 58],
					[0.97, 34],
				];
	near.forEach(([at, r], i) => paintTree(ctx, at * STAGE_W, horizon + 10 + r * 0.16, r, i));
};

/** A round tree full of lights, `r` the half of its crown. */
const paintTree = (ctx: Ctx, x: number, ground: number, r: number, seed: number) => {
	const middle = ground - r * 1.75;
	ctx.strokeStyle = '#1b356f';
	ctx.lineCap = 'round';
	for (const [lean, width] of [
		[0, 0.13],
		[-0.42, 0.07],
		[0.38, 0.07],
	]) {
		ctx.beginPath();
		ctx.moveTo(x, ground);
		ctx.quadraticCurveTo(x, ground - r * 0.7, x + lean * r, middle + r * 0.1);
		ctx.lineWidth = Math.max(1.6, r * width);
		ctx.stroke();
	}
	// the crown: leaves, dark below and lit from the sky above
	for (let i = 0; i < 420; i++) {
		const angle = noise(i, seed + 51) * Math.PI * 2;
		// it is lumpy at the edge
		const edge = r * (0.86 + 0.14 * Math.sin(angle * 5 + seed * 2));
		const far = Math.sqrt(noise(i, seed + 52)) * edge;
		const [dx, dy] = [Math.cos(angle) * far, Math.sin(angle) * far * 0.8];
		const light = clamp01(0.4 - dy / r / 1.7 + (noise(i, seed + 53) - 0.5) * 0.5);
		ctx.fillStyle = alpha(mix('#163672', '#3b74c6', light), 0.9);
		ctx.beginPath();
		ctx.ellipse(x + dx, middle + dy, r * (0.05 + noise(i, seed + 54) * 0.05), r * 0.045, angle * 3, 0, Math.PI * 2);
		ctx.fill();
	}
	glow(ctx, x, middle + r * 0.05, r * 0.95, '#ffbf45', 0.5);
	// the lights hang in strings from the middle of it
	for (let i = 0; i < 90; i++) {
		const string = i % 9;
		const along = Math.floor(i / 9) / 9;
		const angle = -Math.PI * (0.02 + string * 0.12) + (noise(i, seed + 61) - 0.5) * 0.2;
		const far = r * (0.12 + along * 0.72);
		const fall = r * 0.5 * along ** 2;
		const lit = 0.6 + noise(i, seed + 63) * 0.4;
		glow(
			ctx,
			x + Math.cos(angle) * far,
			middle + r * 0.12 + Math.sin(angle) * far + fall,
			r * (0.06 + noise(i, seed + 64) * 0.09),
			'#ffd06a',
			lit
		);
	}
};
const paintLawn = (ctx: Ctx, h: number, camera: Camera) => {
	const horizon = h * HORIZON[camera];
	const lawn = ctx.createLinearGradient(0, horizon, 0, h);
	LAWN.forEach((color, i) => lawn.addColorStop([0, 0.3, 0.62, 1][i], color));
	ctx.fillStyle = lawn;
	ctx.fillRect(0, horizon, STAGE_W, h - horizon);
	// tufts, bigger towards the camera
	for (let i = 0; i < 420; i++) {
		const t = noise(i, 31) ** 1.6;
		const y = lerp(horizon + 6, h, t);
		const s = lerp(3, 30, t);
		ctx.fillStyle = noise(i, 32) > 0.5 ? 'rgb(20 36 92 / 0.1)' : 'rgb(120 150 235 / 0.06)';
		ctx.beginPath();
		ctx.ellipse(noise(i, 33) * STAGE_W, y, s * 1.7, s * 0.34, 0, 0, Math.PI * 2);
		ctx.fill();
	}
};

const paintLines = (ctx: Ctx, h: number, camera: Camera) => {
	const at = (x: number, y: number): Point => ({ x: x * STAGE_W, y: y * h });
	const line = (width: number, a: number, ...points: Array<Point>) => {
		ctx.beginPath();
		points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
		ctx.lineWidth = width;
		ctx.strokeStyle = `rgb(244 247 255 / ${a})`;
		ctx.stroke();
	};
	ctx.lineJoin = 'miter';
	if (camera === 'close') {
		line(2, 0.85, at(-0.02, 0.785), at(0.5, 0.742), at(1.02, 0.732));
		line(1.4, 0.6, at(-0.02, 0.655), at(1.02, 0.63));
		return;
	}
	// the far side, where the other trainer stands, the middle of the court, and our side
	line(1.6, 0.8, at(-0.02, 0.472), at(1.02, 0.502));
	line(1.8, 0.85, at(0.6, 0.49), at(0.12, 0.54), at(0.84, 0.597), at(0.84, 0.584));
	line(3, 0.9, at(-0.02, 0.772), at(0.18, 0.79));
	line(2.8, 0.88, at(0.86, 0.662), at(1.02, 0.67));
	line(4.4, 0.94, at(0.53, 0.805), at(0.824, 0.826), at(0.818, 0.868));
};

const paintLight = (ctx: Ctx, h: number, camera: Camera) => {
	const horizon = h * HORIZON[camera];
	const light = ctx.createRadialGradient(STAGE_W * 0.55, h * 0.55, 30, STAGE_W * 0.55, h * 0.55, h * 0.5);
	light.addColorStop(0, 'rgb(140 170 255 / 0.12)');
	light.addColorStop(1, 'rgb(140 170 255 / 0)');
	ctx.fillStyle = light;
	ctx.fillRect(0, horizon, STAGE_W, h - horizon);
	const dusk = ctx.createLinearGradient(0, h * 0.8, 0, h);
	dusk.addColorStop(0, alpha(mix(LAWN[3], '#0b1020', 0.5), 0));
	dusk.addColorStop(1, alpha(mix(LAWN[3], '#0b1020', 0.5), 0.6));
	ctx.fillStyle = dusk;
	ctx.fillRect(0, h * 0.8, STAGE_W, h * 0.2);
};

/** The park for a screen of `h` stage units, at `scale` real pixels per unit. */
export const paintPark = (h: number, scale: number, camera: Camera, art: ParkArt): HTMLCanvasElement => {
	const [canvas, ctx] = makeCanvas(STAGE_W * scale, h * scale);
	ctx.scale(scale, scale);
	paintLawn(ctx, h, camera);
	paintSky(ctx, h, camera, art);
	paintTrees(ctx, h, camera, scale, art);
	paintLines(ctx, h, camera);
	paintLight(ctx, h, camera);
	return canvas;
};
