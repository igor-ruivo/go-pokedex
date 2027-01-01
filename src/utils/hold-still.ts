/** What is on the page has the height it is going to have by then, its pictures and what was still being worked out included. */
const SETTLED_MS = 1200;

let letGo: (() => void) | undefined;

/**
 * Keeps something where it is on the screen, or brings it to `top` at once and keeps it there, while what is above it on the page gets
 * taller or shorter: until the page has settled, or the reader moves. Browsers do that by themselves only some of the time, and Safari
 * never does, so that the page would jump with some changes and not with others. Only one thing is held at a time, the last one.
 */
export const holdStill = (find: () => Element | null | undefined, top = find()?.getBoundingClientRect().top) => {
	letGo?.();
	if (top === undefined) return;
	const { style } = document.documentElement;
	const until = performance.now() + SETTLED_MS;
	const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
	let frame = 0;
	const stop = () => {
		window.cancelAnimationFrame(frame);
		for (const move of moves) window.removeEventListener(move, stop);
		style.overflowAnchor = '';
		letGo = undefined;
	};
	// before every frame is painted, so that it is never seen anywhere else
	const hold = () => {
		const moved = (find()?.getBoundingClientRect().top ?? top) - top;
		if (Math.abs(moved) > 0.5) window.scrollBy({ top: moved, behavior: 'instant' });
		if (performance.now() > until) stop();
		else frame = window.requestAnimationFrame(hold);
	};
	letGo = stop;
	// or the browser would make up for it a second time
	style.overflowAnchor = 'none';
	for (const move of moves) window.addEventListener(move, stop, { passive: true });
	frame = window.requestAnimationFrame(hold);
};
