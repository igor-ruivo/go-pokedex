/**
 * The event that is open on the Events page, remembered for the browser tab's session (sessionStorage): leave the page, however you
 * come back to it, and the event is still open. Closing it forgets it.
 */
const KEY = 'go-pokedex:calendar:open-event';

export const rememberedEvent = (): string | null => {
	try {
		return window.sessionStorage.getItem(KEY);
	} catch {
		return null;
	}
};

export const rememberEvent = (id: string | null): void => {
	try {
		if (id === null) window.sessionStorage.removeItem(KEY);
		else window.sessionStorage.setItem(KEY, id);
	} catch {
		// storage is off: it is only not remembered
	}
};
