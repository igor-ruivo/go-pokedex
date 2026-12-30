import './index.css';

import { createRoot } from 'react-dom/client';

import { hydrateStorage } from './utils/hydrate-storage';

const boot = async () => {
	// Settings, the saved collection and favorite teams live in IndexedDB but are read synchronously all over the app (and by
	// i18n, as soon as it is imported), so they are loaded first — which is why neither i18n nor the app is imported statically.
	await hydrateStorage();
	// Must initialize before App renders — components call useTranslation() at
	// mount, and scripts/prerender.mjs needs real text in the first paint.
	await import('./i18n');
	const { default: App } = await import('./App');
	createRoot(document.getElementById('root')!).render(<App />);
};

void boot();
