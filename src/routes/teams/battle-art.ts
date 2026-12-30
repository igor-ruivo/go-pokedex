import { goSpriteUrl, spriteUrl } from '../../components/Sprite';
import type { IGamemasterPokemon } from '../../DTOs/IGamemasterPokemon';
import backViews from '../../lib/battle-stage/back-views.json';
import { artOf } from '../../lib/battle-stage/forms';
import { lerp, makeCanvas } from '../../lib/battle-stage/paint';
import { type Camera, paintPark, type ParkArt } from '../../lib/battle-stage/stadium';
import type { Sprite, StageArt } from '../../lib/battle-stage/stage';

/** The pictures the battle stage is painted with. */

let line: Promise<unknown> = Promise.resolve();
/** Paints something when its turn comes: between two of them the page gets to answer to the player. */
export const inTurn = <T>(paint: () => T): Promise<T> => {
	const turn = line.then(() => new Promise((resolve) => window.setTimeout(resolve))).then(paint);
	line = turn.catch(() => undefined);
	return turn;
};

/** The park as it was last painted: it is the same in every battle, and in two sizes at most, that of the lobby and that of the battle. */
const parks = new Map<string, HTMLCanvasElement>();
const PARKS = 4;
const parkOf = (height: number, scale: number, camera: Camera, art: ParkArt) => {
	const key = [height, scale, camera, !!art.park, !!art.clouds].join('|');
	const park = parks.get(key) ?? paintPark(height, scale, camera, art);
	parks.delete(key);
	parks.set(key, park);
	if (parks.size > PARKS) parks.delete(parks.keys().next().value!);
	return park;
};
/** What is in of the pictures the park is made of. */
let parkArt: ParkArt = {};
/** The park for both cameras, each painted when it is first looked at. */
export const parksFor = (height: number, scale: number, art = parkArt): Record<Camera, HTMLCanvasElement> => {
	const painted: Partial<Record<Camera, HTMLCanvasElement>> = {};
	return {
		get field() {
			return (painted.field ??= parkOf(height, scale, 'field', art));
		},
		get close() {
			return (painted.close ??= parkOf(height, scale, 'close', art));
		},
	};
};

const icons = new Map<string, HTMLCanvasElement>();
/** The icon of a type in white or in the dark of the buttons, once it is in. */
export const typeIcon = (type: string, tone: 'white' | 'dark') => icons.get(`${tone}|${type}`);
export const loadTypeIcon = async (type: string) => {
	const image = await loadImage(`/images/types/${type}.png`);
	if (!image || icons.has(`dark|${type}`)) return;
	await inTurn(() => {
		icons.set(`white|${type}`, silhouette(image, '#ffffff'));
		icons.set(`dark|${type}`, silhouette(image, '#141a30'));
	});
};

const images = new Map<string, Promise<HTMLImageElement | undefined>>();
/** A picture, loaded once; `undefined` when it can't be. */
export const loadImage = (url: string, readable = false): Promise<HTMLImageElement | undefined> => {
	let image = images.get(url);
	if (!image) {
		image = new Promise((resolve) => {
			const img = new Image();
			if (readable) img.crossOrigin = 'anonymous';
			img.onload = () => resolve(img);
			img.onerror = () => {
				images.delete(url);
				resolve(undefined);
			};
			img.src = url;
		});
		images.set(url, image);
	}
	return image;
};

/**
 * The Pokémon as the game shows it: unlike the rest of the site, the stage prefers the Pokémon GO picture to the official artwork.
 * Those are of the models that battle in the game, all standing on the same ground, and of their own size.
 */
export const loadPokemon = async (pokemon: IGamemasterPokemon, formId: string) => {
	const art = artOf(formId) ?? pokemon.goImageUrl;
	return (art ? await loadImage(goSpriteUrl(art), true) : undefined) ?? (await loadImage(spriteUrl(pokemon)));
};

const BACKS = new Set<string>(backViews);
/** The ones that look to the right by themselves. */
const LOOK_RIGHT = new Set(['80.fMEGA', '722', '733', '752', '904']);

/** What a Pokémon is drawn from when it is seen from behind. */
interface Back {
	image: HTMLImageElement | undefined;
	/** Whether it has to be turned to the other side to look at its opponent, who stands to the right. */
	turned: boolean;
}
/**
 * The same model from behind. The game has no pictures of that: these were taken of its 3D models, for most Pokémon of the leagues,
 * and all from the same side: they look to the left, like the ones from the front.
 */
export const loadBack = async (pokemon: IGamemasterPokemon): Promise<Back> => {
	const key = pokemon.goImageUrl?.replace(/\.icon\.png$/, '');
	if (!key || !BACKS.has(key)) return { image: undefined, turned: true };
	const image = await loadImage(`/images/battle/back/${key}.webp`);
	return { image, turned: !image || !LOOK_RIGHT.has(key) };
};
const recolor = (image: CanvasImageSource, w: number, h: number, color: string, how: GlobalCompositeOperation) => {
	const [canvas, ctx] = makeCanvas(w, h);
	ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
	ctx.globalCompositeOperation = how;
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	return canvas;
};
/** The shape of a picture in one colour. */
const silhouette = (image: HTMLImageElement, color: string) =>
	recolor(image, image.naturalWidth, image.naturalHeight, color, 'source-in');

/** A canvas to read the pixels of. It is kept in memory: fetching them back from the graphics card holds up the page. */
const makeReadable = (w: number, h: number) => {
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	return canvas.getContext('2d', { willReadFrequently: true })!;
};

/** Where the Pokémon is in its picture, or `undefined` when the browser won't let its pixels be read (the official artwork's). */
const boundsOf = (image: HTMLImageElement) => {
	const { naturalWidth: w, naturalHeight: h } = image;
	const ctx = makeReadable(w, h);
	ctx.drawImage(image, 0, 0);
	try {
		const { data } = ctx.getImageData(0, 0, w, h);
		const box = { left: w, top: h, right: 0, bottom: 0 };
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				if (data[(y * w + x) * 4 + 3] < 40) continue;
				box.left = Math.min(box.left, x);
				box.right = Math.max(box.right, x + 1);
				box.top = Math.min(box.top, y);
				box.bottom = Math.max(box.bottom, y + 1);
			}
		}
		return box.right > box.left ? box : undefined;
	} catch {
		return undefined;
	}
};

/** What is higher than this above our Pokémon's feet, 1 being the size of its picture, is as high up on the screen as the opponent. */
const OPPONENT = 0.65;
/** Draws a picture as wide and high as it is told. */
type Paint = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
/** How far to the right the part of a picture above a line comes, as a share of its width; the line is a share of its height. */
const reachOf = (paint: Paint, line: number): number => {
	const size = 48;
	const rows = Math.floor(line * size);
	if (rows <= 0) return 0;
	const ctx = makeReadable(size, size);
	paint(ctx, size, size);
	try {
		const { data } = ctx.getImageData(0, 0, size, rows);
		let right = 0;
		for (let i = 0; i < rows * size; i++) if (data[i * 4 + 3] > 90) right = Math.max(right, (i % size) + 1);
		return right / size;
	} catch {
		return 1;
	}
};

/** The height of the ground in the Pokémon GO pictures: what ends clearly above it is flying. */
const GROUND = 0.9;

/**
 * The Pokémon cut out of its picture at the size it is drawn at; `px` is a whole picture's size. Without a picture of it from
 * `behind`, it is the one from the front turned to the other side. Another form is as big next to its `first` one as the pictures have them.
 */
export const makeSprite = (image: HTMLImageElement, px: number, behind?: Back, first?: Sprite): Sprite => {
	const { naturalWidth, naturalHeight } = image;
	const full = Math.max(naturalWidth, naturalHeight, 1);
	const found = boundsOf(image);
	const box = found ?? { left: 0, top: 0, right: naturalWidth, bottom: naturalHeight * 0.955 };
	const [bw, bh] = [box.right - box.left, box.bottom - box.top];
	const gap = found ? GROUND - box.bottom / naturalHeight : 0;
	// the smallest Pokémon are a few pixels in the game's own pictures: they stay small, but not that small
	const k = (found ? Math.max(1, Math.min(1.35, Math.sqrt((0.82 * full) / Math.max(bw, bh)))) : 0.86) / full;
	let [w, h] = [bw * k, bh * k];
	const back = behind?.image;
	if (behind) {
		// from behind they are nearer to one size, but a small one still looks small, and a wide one leaves room for the other side
		const ratio = back ? back.naturalWidth / back.naturalHeight : w / h;
		h = Math.min(lerp(h, 0.8, 0.15), 0.88 / ratio);
		w = h * ratio;
	}
	if (first && !back) [w, h] = [bw * first.zoom, bh * first.zoom];
	const zoom = h / bh;
	const [canvas, context] = makeCanvas(w * px, h * px);
	const paint: Paint = (ctx, width, height) => {
		ctx.imageSmoothingQuality = 'high';
		if (behind?.turned) {
			ctx.translate(width, 0);
			ctx.scale(-1, 1);
		}
		if (back) ctx.drawImage(back, 0, 0, width, height);
		else ctx.drawImage(image, box.left, box.top, bw, bh, 0, 0, width, height);
	};
	paint(context, canvas.width, canvas.height);
	const white = recolor(canvas, canvas.width, canvas.height, '#ffffff', 'source-in');
	return {
		image: canvas,
		white,
		w,
		h,
		hover: gap > 0.07 ? Math.min(gap, 0.3) : 0,
		zoom,
		mid: ((box.left + box.right) / 2 - naturalWidth / 2) * zoom * (behind?.turned ? -1 : 1),
		...(behind && { reach: reachOf(paint, 1 - OPPONENT / h) }),
	};
};

const TRAINERS = ['candela', 'blanche', 'spark'] as const;
/** How much narrower a trainer is than their picture, which is stretched to a square. */
const TRAINER_RATIO = 0.74;

const usedUp = new Map<HTMLImageElement, HTMLCanvasElement>();
/** The game's own pictures of its battles; `rival` is anything that tells one opponent from another. */
export const loadStageArt = async (rival: string): Promise<StageArt> => {
	const who = TRAINERS[Array.from(rival).reduce((sum, c) => sum + c.charCodeAt(0), 0) % TRAINERS.length];
	const names = ['shield', 'ball', 'run', 'park', 'clouds', who];
	const [shield, ball, run, park, clouds, trainer] = await Promise.all(
		names.map((name) => loadImage(`/images/battle/${name}.webp`))
	);
	parkArt = { park, clouds };
	const used = (image: HTMLImageElement | undefined, color: string) => {
		if (!image) return undefined;
		const canvas = usedUp.get(image) ?? recolor(image, image.naturalWidth, image.naturalHeight, color, 'source-atop');
		usedUp.set(image, canvas);
		return canvas;
	};
	// the dark stays inside the shape it is put over
	return {
		shield,
		shieldUsed: used(shield, 'rgb(74 52 86 / 0.86)'),
		ball,
		ballOut: used(ball, 'rgb(98 108 132 / 0.82)'),
		run,
		trainer: trainer && {
			image: trainer,
			ratio: (trainer.naturalWidth / trainer.naturalHeight) * TRAINER_RATIO,
		},
	};
};
