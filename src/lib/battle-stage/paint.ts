/** Small drawing helpers of the battle stage (see scene.ts). */

export type Ctx = CanvasRenderingContext2D;
export interface Point {
	x: number;
	y: number;
}

export const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOut = (t: number) => 1 - (1 - t) ** 3;
export const easeIn = (t: number) => t ** 3;
/** 0 → 1 → 0 */
export const bump = (t: number) => Math.sin(Math.PI * clamp01(t));

/** A number in 0..1 that is always the same for the same input: what is scattered on screen stays put between two frames. */
export const noise = (n: number, seed = 0): number => {
	const x = Math.sin(n * 127.1 + seed * 311.7 + 17.3) * 43758.5453;
	return x - Math.floor(x);
};

export const makeCanvas = (width: number, height: number): [HTMLCanvasElement, Ctx] => {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
	return [canvas, canvas.getContext('2d')!];
};

export const roundRect = (ctx: Ctx, x: number, y: number, w: number, h: number, r: number) => {
	const k = Math.min(r, w / 2, h / 2);
	ctx.beginPath();
	ctx.moveTo(x + k, y);
	ctx.arcTo(x + w, y, x + w, y + h, k);
	ctx.arcTo(x + w, y + h, x, y + h, k);
	ctx.arcTo(x, y + h, x, y, k);
	ctx.arcTo(x, y, x + w, y, k);
	ctx.closePath();
};

/** `#rrggbb` with an opacity. */
export const alpha = (hex: string, a: number): string => {
	const n = Number.parseInt(hex.slice(1), 16);
	return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${a})`;
};

/** `#rrggbb` mixed with another colour, `t` of the way to it. */
export const mix = (hex: string, other: string, t: number): string => {
	const a = Number.parseInt(hex.slice(1), 16);
	const b = Number.parseInt(other.slice(1), 16);
	const at = (shift: number) => Math.round(lerp((a >> shift) & 255, (b >> shift) & 255, t));
	return `#${((1 << 24) | (at(16) << 16) | (at(8) << 8) | at(0)).toString(16).slice(1)}`;
};

const GLOW = 64;
const glows = new Map<string, HTMLCanvasElement>();
/** A soft ball of light, drawn from a ready-made picture: a gradient or a blur for each particle is what makes slow devices stutter. */
export const glow = (ctx: Ctx, x: number, y: number, r: number, color: string, opacity = 1) => {
	if (r <= 0 || opacity <= 0) return;
	let ball = glows.get(color);
	if (!ball) {
		const [canvas, c] = makeCanvas(GLOW, GLOW);
		const g = c.createRadialGradient(GLOW / 2, GLOW / 2, 0, GLOW / 2, GLOW / 2, GLOW / 2);
		g.addColorStop(0, alpha(mix(color, '#ffffff', 0.75), 1));
		g.addColorStop(0.28, alpha(mix(color, '#ffffff', 0.25), 0.85));
		g.addColorStop(0.6, alpha(color, 0.28));
		g.addColorStop(1, alpha(color, 0));
		c.fillStyle = g;
		c.fillRect(0, 0, GLOW, GLOW);
		glows.set(color, (ball = canvas));
	}
	const before = ctx.globalAlpha;
	ctx.globalAlpha = before * Math.min(1, opacity);
	ctx.drawImage(ball, x - r, y - r, r * 2, r * 2);
	ctx.globalAlpha = before;
};

/** Text that fits a width: cut with an ellipsis when it doesn't. */
export const fitText = (ctx: Ctx, text: string, width: number): string => {
	if (ctx.measureText(text).width <= width) return text;
	const letters = Array.from(text);
	while (letters.length > 1 && ctx.measureText(`${letters.join('').trimEnd()}…`).width > width) letters.pop();
	return `${letters.join('').trimEnd()}…`;
};

/** Text with a dark edge around it, readable over anything. */
export const outlined = (ctx: Ctx, text: string, x: number, y: number, fill: string, edge = 5) => {
	ctx.lineJoin = 'round';
	ctx.lineWidth = edge;
	ctx.strokeStyle = 'rgb(8 12 26 / 0.85)';
	ctx.strokeText(text, x, y);
	ctx.fillStyle = fill;
	ctx.fillText(text, x, y);
};

/** Text broken into lines that fit a width; a language that doesn't use spaces breaks anywhere. */
export const wrapText = (ctx: Ctx, text: string, width: number): Array<string> => {
	const words = text.includes(' ') ? text.split(' ') : Array.from(text);
	const gap = text.includes(' ') ? ' ' : '';
	const lines: Array<string> = [];
	let line = '';
	for (const word of words) {
		const longer = line ? line + gap + word : word;
		if (line && ctx.measureText(longer).width > width) {
			lines.push(line);
			line = word;
		} else line = longer;
	}
	return line ? [...lines, line] : lines;
};
