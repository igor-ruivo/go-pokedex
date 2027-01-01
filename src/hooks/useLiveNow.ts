import { useSyncExternalStore } from 'react';

import type { IPostEntry } from '../DTOs/INews';
import { lastChange, nowAsEventTime } from '../lib/format';

/**
 * The clock of whatever on the page goes by the time of the events: one for all of it, so everything changes together. It ticks right as
 * each second begins, and at once when the page is back in sight, as a hidden one (or a phone that was locked) has its timers held back.
 */
const listeners = new Set<() => void>();
let timer: number | undefined;

const waitForNextSecond = () => {
	clearTimeout(timer);
	timer = window.setTimeout(tick, 1000 - (Date.now() % 1000));
};
const tick = () => {
	waitForNextSecond();
	for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	if (listeners.size === 1) {
		waitForNextSecond();
		document.addEventListener('visibilitychange', tick);
	}
	return () => {
		listeners.delete(listener);
		if (listeners.size > 0) return;
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', tick);
	};
};

/** The second it is now, in the events' own time (see `nowAsEventTime`). */
const thisSecond = () => Math.floor(nowAsEventTime() / 1000) * 1000;

/**
 * `nowAsEventTime()`, re-read every second while mounted. For anything that
 * renders a live countdown (e.g. Calendar's mini-chip "Xh left"/"Xm left"/
 * "Xs left" note) — a plain `nowAsEventTime()` call only advances on whatever
 * next unrelated re-render happens to occur, so a static, open browser tab
 * would show a frozen countdown instead of a ticking one.
 */
export const useLiveNow = (): number => useSyncExternalStore(subscribe, thisSecond);

/**
 * What a list of events goes by to tell which are over, on, or still to come. It is as right as `useLiveNow`, to the second, but only
 * changes when one of them begins or ends (see `lastChange`): the list isn't made anew every second.
 */
export const useEventsNow = (events: ReadonlyArray<Pick<IPostEntry, 'startDate' | 'endDate'>>): number =>
	useSyncExternalStore(subscribe, () => lastChange(events, thisSecond()));
