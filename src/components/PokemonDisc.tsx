import type { ReactNode } from 'react';

import type { IGamemasterPokemon } from '../DTOs/IGamemasterPokemon';
import { typeVar } from '../lib/types';
import { ShadowMark } from './ShadowMark';
import { SpriteImg } from './Sprite';

/**
 * The round picture of a Pokémon wherever one stands for itself in a row or a list: a flat disc with a double outline in the
 * colours of its types, half and half. A Shadow Pokémon carries its mark; any other mark (`children`) is up to who shows it. How big
 * it is comes from CSS (`--disc`).
 */
export const PokemonDisc = ({
	pokemon,
	shadow = pokemon.isShadow,
	className,
	title,
	children,
}: {
	pokemon: IGamemasterPokemon;
	shadow?: boolean | undefined;
	className?: string | undefined;
	title?: string | undefined;
	children?: ReactNode;
}) => {
	const [first, second = first] = pokemon.types;
	return (
		<span
			className={className ? `r-disc ${className}` : 'r-disc'}
			title={title}
			style={{ ['--tc' as string]: typeVar(first), ['--tc2' as string]: typeVar(second) }}
		>
			<SpriteImg pokemon={pokemon} loading='lazy' className='r-disc-art' />
			{children}
			{shadow && <ShadowMark />}
		</span>
	);
};
