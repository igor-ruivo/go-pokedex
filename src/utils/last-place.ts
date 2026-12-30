/**
 * Where this tab was on the site when a page of it was last closed, so that a reload ends up where it began.
 *
 * Browsers put a reloaded page back to where it was by themselves, but only while it loads: too early for one that is still waiting for
 * its data, and they settle for the top, or for wherever its loading screen ends. And most addresses go through 404.html on the site,
 * after which a browser doesn't know that it was reloading anything.
 */
export interface Place {
	url: string;
	/** How far down it was scrolled. */
	y: number;
	/** `Date.now()` when it was left. */
	at: number;
}

const KEY = 'last-place';
/** The same address again this soon is a reload, whatever the browser calls it. */
const RELOAD_MS = 10_000;
/** The page is as it will be once its height has been the same for this long. */
const SETTLED_MS = 1000;
/** No page takes longer than this to be back. */
const LIMIT_MS = 10_000;
/** A page may come back a little shorter than it was. */
const SLACK = 80;

const readPlace = (): Place | undefined => {
	try {
		return (JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Place | null) ?? undefined;
	} catch {
		return undefined;
	}
};

const visitType = () =>
	(performance.getEntriesByType('navigation') as Array<PerformanceNavigationTiming | undefined>)[0]?.type;

/** Whether opening `url` is coming back to `place`: by a reload or the browser's history, not by following a link to it again. */
export const isBackAt = (place: Place | undefined, url: string, type: string | undefined, now = Date.now()): boolean =>
	place?.url === url && (type === 'reload' || type === 'back_forward' || now - place.at < RELOAD_MS);

/** Whether this tab had the site open before, and so everything the site is made of. index.html looks for the same. */
export const wasHereBefore = (): boolean => visitType() === 'reload' || readPlace() !== undefined;

/** Where the page is on its way back to. */
let goal: number | undefined;

/** Goes back to where the page was, as soon as there is enough of it, and stays there until it is complete or the reader moves. */
const returnTo = (y: number) => {
	const { pathname } = window.location;
	history.scrollRestoration = 'manual';
	goal = y;
	let frame = 0;
	let end = 0;
	let changed = 0;
	const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
	const stop = () => {
		window.cancelAnimationFrame(frame);
		for (const move of moves) window.removeEventListener(move, stop);
		goal = undefined;
		// from here on the browser's own memory is right again
		history.scrollRestoration = 'auto';
	};
	// every frame, since not all that moves the end of the page changes its height: a phone's bars, or something that is too wide at first
	const hold = (now: number) => {
		const last = document.documentElement.scrollHeight - window.innerHeight;
		if (last !== end) [end, changed] = [last, now];
		const isEnough = end >= y - SLACK;
		if (window.location.pathname !== pathname || now > LIMIT_MS || (isEnough && now - changed > SETTLED_MS)) {
			stop();
			return;
		}
		if (isEnough && Math.abs(window.scrollY - Math.min(y, end)) > 1) window.scrollTo(0, y);
		frame = window.requestAnimationFrame(hold);
	};
	for (const move of moves) window.addEventListener(move, stop, { passive: true });
	frame = window.requestAnimationFrame(hold);
};

/** Called once, before the app starts. */
export const keepPlace = () => {
	const place = readPlace();
	const { href } = window.location;
	if (place && place.y > 0 && isBackAt(place, href, visitType())) returnTo(place.y);
	window.addEventListener('pagehide', () => {
		const left: Place = { url: window.location.href, y: goal ?? Math.round(window.scrollY), at: Date.now() };
		// (it is kept per step of the history, so a page closed on its way back must not leave it off)
		history.scrollRestoration = 'auto';
		try {
			sessionStorage.setItem(KEY, JSON.stringify(left));
		} catch {
			// blocked: the browser does what it can
		}
	});
};
