import { useTranslation } from 'react-i18next';

import { BrandMark } from '../../components/BrandMark';

/** The top of the home page: whose it is and what it is for, in one flat panel with a Poké Ball rolling out of it. */
export const HomeHero = () => {
	const { t } = useTranslation('home');
	return (
		<header className='h-hero'>
			<svg className='h-hero-ball' viewBox='0 0 400 400' aria-hidden='true'>
				<circle cx='200' cy='200' r='200' fill='#11151c' />
				<path d='M12 182a189 189 0 0 1 376 0Z' fill='#ff5b5b' />
				<path d='M12 218a189 189 0 0 0 376 0Z' fill='#f4f4f5' />
				<circle cx='200' cy='200' r='66' fill='#11151c' />
				<circle cx='200' cy='200' r='46' fill='#f4f4f5' />
				<circle cx='200' cy='200' r='30' fill='#11151c' />
				<circle cx='200' cy='200' r='22' fill='#f4f4f5' />
			</svg>
			<div>
				<h1>
					<BrandMark label='GO' />
					<span>Pokédex</span>
				</h1>
				<p>{t('home:hero.title')}</p>
			</div>
		</header>
	);
};
