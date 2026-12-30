import { useEffect, useLayoutEffect } from 'react';

import { filesLoading } from '../utils/query-client';
import { isAllHere, logoIsHeld, rememberLoaded } from '../utils/startup-logo';

/** The longest the logo stays, counted from the opening of the page. The same as in index.html, for when the app itself doesn't arrive. */
const LIMIT_MS = 8000;
const CHECK_EVERY_MS = 30;

/** The typefaces' stylesheet (index.html puts it to use, `media`, once it is here), and then the typefaces the page's text asks for. */
const fontsLoading = () => {
	const sheet = document.querySelector<HTMLLinkElement & { failed?: boolean }>(
		'link[rel="stylesheet"][href*="fonts.googleapis.com"]'
	);
	if (!sheet || sheet.failed) return false;
	// (the pages saved with an older index.html have a plain link, which has done its work before the app starts)
	if (sheet.media === 'print') return true;
	// a browser asks for a typeface when it lays out text in it, so that has to have happened
	document.body.getBoundingClientRect();
	return document.fonts.status === 'loading';
};

const lift = () => document.documentElement.removeAttribute('data-booting');

/**
 * Keeps the loading logo that a page starts with (`data-booting`: index.html, index.css) until there is a finished page to show instead: its
 * typefaces and the files it is made of have arrived. Not its pictures, nor anything that is worked out from those files.
 * With all of that on the device already (a reload) there is nothing to wait for: the page is there from the app's first render on.
 */
export const useStartupLogo = () => {
	useLayoutEffect(() => {
		if (isAllHere()) lift();
	}, []);
	// an effect of the outermost component runs after those of the whole page, which is when they ask for their files
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let ready = 0;
		const check = () => {
			ready = fontsLoading() || filesLoading() || logoIsHeld() ? 0 : ready + 1;
			// twice in a row, since what has just arrived may make the page ask for more
			if (ready < 2 && performance.now() < LIMIT_MS) timer = setTimeout(check, CHECK_EVERY_MS);
			else {
				lift();
				if (ready >= 2) rememberLoaded();
			}
		};
		check();
		return () => clearTimeout(timer);
	}, []);
};
