import './index.css';

import { createRoot } from 'react-dom/client';

import { hydrateStorage } from './utils/hydrate-storage';
import { keepPlace } from './utils/last-place';

const boot = async () => {
	// Settings, the saved collection and favorite teams live in IndexedDB but are read synchronously all over the app (and by
	// i18n, as soon as it is imported), so they are loaded first — which is why neither i18n nor the app is imported statically.
	await hydrateStorage();
	// Must initialize before App renders — components call useTranslation() at
	// mount, and scripts/prerender.mjs needs real text in the first paint.
	await import('./i18n');
	const { default: App } = await import('./App');
	const container = document.getElementById('root')!;
	const page = document.documentElement;
	if (page.hasAttribute('data-booting')) {
		// the markup the page was saved with was never on screen, and from here on what is in there takes its room (index.css)
		container.replaceChildren();
		page.setAttribute('data-booting', 'app');
	}
	createRoot(container).render(<App />);
};

keepPlace();
void boot();
