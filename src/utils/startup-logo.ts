import { dexSnapshotGoodUntil } from './dex-snapshot';
import { wasHereBefore } from './last-place';

let held = 0;

/** Has the loading logo of the start wait for `load` too (see useStartupLogo.ts), whether it works out or not. */
export const holdLogoFor = async <T>(load: Promise<T>): Promise<T> => {
	held++;
	try {
		return await load;
	} finally {
		held--;
	}
};

export const logoIsHeld = () => held > 0;

/** Until when everything that was loaded is good. index.html reads it too. */
const LOADED_UNTIL = 'loaded-until';

/** Remembers that everything has been loaded, and until when nothing newer is looked for. */
export const rememberLoaded = () => {
	const until = dexSnapshotGoodUntil();
	if (until === undefined) return;
	try {
		localStorage.setItem(LOADED_UNTIL, String(until));
	} catch {
		// blocked: the next visit starts with the logo
	}
};

/**
 * Whether the page has nothing to wait for: this tab had it open already, or all of it was loaded a short while ago. index.html goes by the same, to
 * decide when the logo appears; the pages saved before it did (scripts/prerender.mjs) don't, so it is worked out here again.
 */
export const isAllHere = (): boolean => {
	try {
		return wasHereBefore() || Date.now() < Number(localStorage.getItem(LOADED_UNTIL));
	} catch {
		return false;
	}
};
