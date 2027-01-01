import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

/** A phone that is held sideways (a small screen with a keyboard over half of it is as low, but not as wide); the same as in battle.css. */
const SIDEWAYS = '(orientation: landscape) and (min-width: 560px) and (max-height: 500px) and (pointer: coarse)';
export const isSideways = () => window.matchMedia(SIDEWAYS).matches;

/** Tells when the phone is turned on its side. */
export const useSideways = (onSideways: () => void) => {
	useEffect(() => {
		const query = window.matchMedia(SIDEWAYS);
		const turned = () => {
			if (query.matches) onSideways();
		};
		query.addEventListener('change', turned);
		return () => query.removeEventListener('change', turned);
	}, [onSideways]);
};

type Lockable = Partial<ScreenOrientation> & { lock?: (to: 'portrait') => Promise<void> };
const PHONE = 600;

/**
 * Battles are for a phone that is held upright. Where the system lets a page decide that (an installed app on Android), the screen doesn't
 * turn at all; everywhere else, Safari included, what there is to see sideways is that it has to be turned back.
 */
export const Upright = () => {
	const { t } = useTranslation('battle');
	useEffect(() => {
		const { orientation, width, height } = window.screen as Omit<Screen, 'orientation'> & { orientation?: Lockable };
		if (!orientation?.lock || Math.min(width, height) >= PHONE) return;
		const lock = async () => {
			try {
				await orientation.lock?.('portrait');
			} catch {
				// it is not for the page to decide here
			}
		};
		void lock();
		return () => {
			try {
				orientation.unlock?.();
			} catch {
				// nor was it locked
			}
		};
	}, []);
	return (
		<div className='r-bt-upright' role='alert'>
			<svg viewBox='0 0 24 24' aria-hidden='true'>
				<rect x='7' y='2.5' width='10' height='19' rx='2.4' />
				<path d='M10.8 18.6h2.4' />
			</svg>
			<p>{t('battle:upright')}</p>
		</div>
	);
};
