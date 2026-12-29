import { execSync } from 'node:child_process';

import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import hoverMedia from './scripts/postcss-hover-media.mjs';

// The commit this build is made from (marked when the working tree has uncommitted changes) and when it was built: shown in
// the app menu so a deployed copy can be told apart from another (see src/lib/app-version.ts).
const git = (command: string): string => {
	try {
		return execSync(`git ${command}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
	} catch {
		return '';
	}
};
const commit = git('rev-parse --short=7 HEAD');
const appCommit = commit ? (git('status --porcelain') ? `${commit}-dirty` : commit) : 'unknown';

// No config existed before this — every previous default (root, base '/',
// outDir 'dist', publicDir 'public', …) is kept as-is; this only adds the
// PWA plugin on top.
export default defineConfig({
	define: {
		__APP_COMMIT__: JSON.stringify(appCommit),
		__APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
	},
	build: {
		rollupOptions: {
			output: {
				// The entry script and stylesheet keep one name across builds. The pages saved by scripts/prerender.mjs (for
				// crawlers, refreshed rarely) point at them, so they always start the current app; everything else is hashed.
				entryFileNames: 'assets/app.js',
				chunkFileNames: 'assets/[name]-[hash].js',
				assetFileNames: (asset) =>
					(asset.names ?? []).includes('index.css') ? 'assets/app.css' : 'assets/[name]-[hash][extname]',
			},
		},
	},
	// every `:hover` style applies only where there is a hover (a mouse, a trackpad), never on a touch screen
	css: { postcss: { plugins: [hoverMedia()] } },
	plugins: [
		VitePWA({
			// public/manifest.json (already linked from index.html) stays the
			// single source of truth for name/icons/colours — the plugin only
			// adds the service worker + its registration, not a second manifest.
			manifest: false,
			registerType: 'autoUpdate',
			// Runs during `vite build`, before scripts/prerender.mjs adds the
			// ~2,000 per-Pokémon/move HTML files to dist/ — so the precache
			// glob below only ever sees the SPA shell (index.html + hashed
			// JS/CSS/icons), never those, which is deliberate on two counts:
			// precaching thousands of individual pages would bloat the service
			// worker's install size for near-zero benefit (a visitor only ever
			// lands on one or two of them), and — more importantly — this site
			// cares about those pages staying live-fresh (PvP/raid rankings,
			// the calendar), which an offline cache would fight against. Only
			// the app shell itself is worth precaching.
			includeAssets: ['favicon.ico', 'logo.svg', 'logo192.png', 'logo512.png'],
			workbox: {
				globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
				// a picture of every Pokémon from behind: only what a battle needs is downloaded, when it is played
				globIgnores: ['**/node_modules/**/*', 'images/battle/**'],
				// Precached URLs get their own content hash from Vite already
				// (index-XXXX.js etc.), so a stale cache entry is never served
				// after a new deploy — `autoUpdate` activates the new service
				// worker (and its fresh precache) automatically, no user
				// interaction needed.
				cleanupOutdatedCaches: true,
				// The one exception: the entry script and stylesheet keep the same name across builds (see rollupOptions above), so
				// their URL says nothing about their content. The plugin's default (`/^assets\//`) treats every file under assets/ as
				// versioned by its name and never downloads a cached one again, which kept returning visitors on the app.js they first
				// got, however many deploys followed.
				dontCacheBustURLsMatching: /^assets\/(?!app\.(js|css)$)/,
				// No SPA navigation fallback: the precached index.html is the *prerendered home page*
				// (scripts/prerender.mjs overwrites it), so serving it for /calendar/events etc. flashed
				// the home page on reload until React mounted. Navigations go to the network instead,
				// which already has a prerendered file per page (or 404.html's redirect for the rest).
				navigateFallback: null,
			},
		}),
	],
});
