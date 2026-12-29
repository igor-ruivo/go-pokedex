import { useEffect } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';

import { RAID_TYPE_KEYS } from '../lib/types';
import { useMoves } from '../queries/moves';
import { usePokemon } from '../queries/pokemon';

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Static, non-parameterised pages — kept in sync by hand with
 *  scripts/prerender.mjs's STATIC_PAGES (that script can't import this file:
 *  it runs under plain Node, this runs in the browser). */
const STATIC_PAGES: Record<string, { title: string; description: string; image?: string }> = {
	'/': {
		title: 'GO Pokédex',
		description:
			'Live Pokémon GO events and raids, PvP and raid rankings, a team builder that knows your collection, and search strings to clean your storage.',
	},
	'/rankings/pokedex': {
		title: 'Pokédex — GO Pokédex',
		description:
			'A complete Pokémon GO Pokédex — search and analyse Pokémon IVs, stats, PvP rankings and raid counters.',
	},
	'/about': {
		title: 'About and Credits — GO Pokédex',
		description:
			'What GO Pokédex is, who it is built on, what it stores about you, and the unofficial-fan-project disclaimer.',
	},
	'/rankings/great': {
		title: 'Great League Rankings — GO Pokédex',
		description: 'Top-ranked Pokémon GO attackers for the Great League (1500 CP), with counters and matchups.',
		image: '/images/leagues/cups/pogo_great_league.png',
	},
	'/rankings/ultra': {
		title: 'Ultra League Rankings — GO Pokédex',
		description: 'Top-ranked Pokémon GO attackers for the Ultra League (2500 CP), with counters and matchups.',
		image: '/images/leagues/cups/pogo_ultra_league.png',
	},
	'/rankings/master': {
		title: 'Master League Rankings — GO Pokédex',
		description: 'Top-ranked Pokémon GO attackers for the Master League, with counters and matchups.',
		image: '/images/leagues/cups/pogo_master_league.png',
	},
	'/rankings/raid': {
		title: 'Best Raid Attackers — GO Pokédex',
		description: 'Top Pokémon GO raid attackers ranked by DPS and TDO, per type.',
		image: '/images/og/raids/tier-5.png',
	},
	'/teams': {
		title: 'PvP Team Builder — GO Pokédex',
		description:
			'Rate a team of 3 for Pokémon GO Great, Ultra and Master League: threat score, type coverage, bulk, and the best lead, switch and closer order.',
		image: '/images/leagues/great.png',
	},
	'/teams/battle': {
		title: 'PvP Battle Simulator — GO Pokédex',
		description:
			'Play and simulate Pokémon GO PvP battles, 1v1 or 3v3 with switching, for Great, Ultra and Master League: who wins with 0, 1 or 2 shields, move by move.',
		image: '/images/leagues/great.png',
	},
	'/teams/top': {
		title: 'Best PvP Teams — GO Pokédex',
		description:
			'The best 3-Pokémon teams for Pokémon GO Great, Ultra and Master League, ranked with their best movesets and top IVs.',
		image: '/images/leagues/master.png',
	},
	'/teams/favorites': {
		title: 'Favorite PvP Teams — GO Pokédex',
		description: 'Your saved Pokémon GO PvP teams, rated for Great, Ultra and Master League.',
		image: '/images/leagues/great.png',
	},
	'/teams/collection': {
		title: 'My Pokémon Collection — GO Pokédex',
		description:
			'Save Pokémon builds by league, customize their moves and IVs, and compare teams made from your collection.',
		image: '/images/leagues/great.png',
	},
	'/moves': {
		title: 'Moves — GO Pokédex',
		description: 'Every fast and charged move in Pokémon GO, with PvE and PvP stats.',
	},
	'/types': {
		title: 'Type Chart — GO Pokédex',
		description: 'The full Pokémon GO type-effectiveness chart.',
		image: '/images/og/types/psychic.png',
	},
	'/calendar/events': {
		title: 'Events Calendar — GO Pokédex',
		description: 'Current and upcoming Pokémon GO events, raid bosses, spawns and eggs.',
		image: '/images/og/nav/calendar.png',
	},
	'/calendar/bosses': {
		title: 'Current Raid Bosses — GO Pokédex',
		description: 'The current Pokémon GO raid boss lineup, by tier.',
		image: '/images/og/raids/mega.png',
	},
	'/calendar/max': {
		title: 'Current Max Battles — GO Pokédex',
		description: 'The Dynamax and Gigantamax Pokémon in Pokémon GO Max Battles right now, by tier.',
		image: '/images/og/nav/calendar.png',
	},
	'/calendar/spawns': {
		title: 'Current Spawns — GO Pokédex',
		description: 'What’s currently spawning in the wild in Pokémon GO.',
		image: '/images/og/nav/spawns.png',
	},
	'/calendar/rockets': {
		title: 'Team GO Rocket Lineups — GO Pokédex',
		description: 'Current Team GO Rocket grunt, leader and boss Pokémon lineups.',
		image: '/images/og/NPC/giovanni.png',
	},
	'/calendar/eggs': {
		title: 'Egg Chart — GO Pokédex',
		description: 'The current Pokémon GO egg-hatch chart, by distance.',
		image: '/images/og/eggs/10km.png',
	},
	'/search-strings/non-meta-relevant': {
		title: 'Mass Delete Non-Meta Pokémon — GO Pokédex',
		description:
			'Generate a Pokémon GO search-bar query that finds every catch that isn’t competitively relevant anywhere — ' +
			'not in Great, Ultra, or Master League, and not in raids — so you can clear them out in one pass.',
		image: '/images/og/nav/search-strings.png',
	},
	'/search-strings/non-perfect-ivs': {
		title: 'Mass Delete Non-Perfect IV Pokémon — GO Pokédex',
		description:
			'Generate a Pokémon GO search-bar query that finds every catch that isn’t a perfect (100%) IV Pokémon, ' +
			'regardless of whether the species itself is currently good or bad in the meta.',
		image: '/images/og/nav/search-strings.png',
	},
	'/search-strings/tradeable': {
		title: 'Find Pokémon Worth Trading — GO Pokédex',
		description:
			'Generate a Pokémon GO search-bar query for catches worth trading away — meta-relevant for Master League or ' +
			'raids, with IVs that still have room to improve.',
		image: '/images/og/nav/search-strings.png',
	},
};

/** `/rankings/raid` — title/canonical for a specific type, one real page
 *  each (e.g. /rankings/raid/fire — see R.rankings). Its own function, not a
 *  STATIC_PAGES lookup by raw pathname: the FilterBar can change the *type*
 *  without changing the URL *path* (it only ever writes `?type=`), so the
 *  effective type has to be read live from the query param first, falling
 *  back to the path segment only when the query hasn't been touched yet —
 *  otherwise switching type from the UI would leave the title/canonical
 *  pointing at whatever type the page happened to load with. */
const raidTypePage = (typeParam: string | undefined, queryType: string | null) => {
	const t = (queryType ?? typeParam ?? '').toLowerCase();
	if (!RAID_TYPE_KEYS.includes(t)) return { path: '/rankings/raid', ...STATIC_PAGES['/rankings/raid'] };
	return {
		path: `/rankings/raid/${t}`,
		title: `Best ${capitalize(t)} Raid Attackers — GO Pokédex`,
		description: `Top ${capitalize(t)}-type Pokémon GO raid attackers ranked by DPS and TDO.`,
		image: `/images/og/types/${t}.png`,
	};
};

/** The tab-specific part of a Pokémon page's title — kept distinct from the
 *  canonical URL/description (those still always collapse to the one real
 *  prerendered `/pokemon/:speciesId` page, unchanged) so a search result or
 *  a browser tab reflects which tab you're actually looking at, e.g.
 *  "Bulbasaur IV Table" rather than a generic title frozen at whichever tab
 *  the page happened to load on first. */
const pokemonTabTitle = (name: string, tab: string | undefined, kind: string | null) => {
	switch (tab) {
		case 'moves':
			return kind === 'fast'
				? `${name} Fast Moves`
				: kind === 'charged'
					? `${name} Charged Moves`
					: `All ${name} Moves`;
		case 'combat':
			return `${name} Combat Stats & Type Effectiveness`;
		case 'counters':
			return `Top ${name} Counters`;
		case 'iv-table':
			return `${name} IV Table`;
		case 'strings':
			return `${name} Search Strings`;
		default:
			return `${name} League Rankings`;
	}
};

const upsert = (selector: string, attrs: Record<string, string>) => {
	let el = document.querySelector(selector);
	if (!el) {
		el = document.createElement(selector.startsWith('link') ? 'link' : 'meta');
		document.head.appendChild(el);
	}
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
};

/**
 * Keeps <title>/description/canonical/Open-Graph tags in sync with the
 * CURRENT route on every client-side navigation. `scripts/prerender.mjs`
 * already bakes these in correctly for the very first load of a canonical
 * URL — this covers everything that isn't that:
 *   - client-side navigation to a *different* Pokémon/move (without this,
 *     the tab title and OG tags stay frozen at whatever the very first
 *     static page had — clicking from Pikachu to Charizard never updated
 *     the title at all).
 *   - any tab (`/pokemon/x/moves`) or query-param (`?lg=`, `?sort=`, …)
 *     variant, whose canonical always collapses back to the one real
 *     prerendered URL, so a crawler that somehow reaches one doesn't read
 *     it as a separate duplicate page competing with the real one.
 */
export const usePageMeta = (unseenCount = 0) => {
	const { pathname } = useLocation();
	const { speciesId, moveId, type: typeParam, tab: tabParam } = useParams();
	const [searchParams] = useSearchParams();
	const queryType = searchParams.get('type');
	const queryKind = searchParams.get('kind');
	const { gamemasterPokemon, fetchCompleted: pokemonReady } = usePokemon();
	const { moves, movesFetchCompleted } = useMoves();

	useEffect(() => {
		// A Pokémon's or move's own title is only known once its data is in: until then the tags stay as they were (the prerendered
		// ones), not reset to the generic site title for the moment it takes the data to arrive.
		if (speciesId && pathname.startsWith('/pokemon/') && !pokemonReady) return;
		if (moveId && pathname.startsWith('/move/') && !movesFetchCompleted) return;
		const origin = window.location.origin;
		let title = 'GO Pokédex';
		let description =
			'A complete Pokémon GO Pokédex — search and analyse Pokémon IVs, stats, PvP rankings and raid counters.';
		let canonicalPath = pathname;
		let image: string | undefined;

		if (speciesId && pathname.startsWith('/pokemon/')) {
			canonicalPath = `/pokemon/${speciesId}`;
			const p = gamemasterPokemon[speciesId];
			if (p) {
				const types = (p.types ?? []).join('/');
				title = pokemonTabTitle(p.speciesName, tabParam, queryKind);
				description = `${p.speciesName}${types ? ` (${types})` : ''} in Pokémon GO — IVs, best moveset, PvP rankings and raid counters.`;
				// Points at the padded copy scripts/prerender.mjs bakes for this
				// species (see pad-image.mjs) rather than p.imageUrl's raw sprite
				// directly, so a client-side nav's tags stay visually consistent
				// with what a crawler sees on the prerendered page itself.
				image = p.imageUrl ? `/images/og/pokemon/${p.speciesId}.png` : undefined;
			}
		} else if (moveId && pathname.startsWith('/move/')) {
			canonicalPath = `/move/${encodeURIComponent(moveId)}`;
			const m = moves[moveId];
			if (m) {
				const name = m.moveName?.en ?? m.moveId;
				const typeLabel = m.type ? m.type[0].toUpperCase() + m.type.slice(1) : '';
				title = `${name} — GO Pokédex`;
				description = `${name} (${typeLabel}${m.isFast ? ' · Fast move' : ' · Charged move'}) — Pokémon GO move stats: damage, energy, DPS and best Pokémon that learn it.`;
				image = m.type ? `/images/og/types/${m.type}.png` : undefined;
			}
		} else if (pathname.startsWith('/rankings/raid')) {
			const page = raidTypePage(typeParam, queryType);
			canonicalPath = page.path;
			title = page.title;
			description = page.description;
			image = page.image;
		} else {
			const hit = STATIC_PAGES[pathname];
			if (hit) {
				title = hit.title;
				description = hit.description;
				image = hit.image;
			}
		}

		// The generic logo (a square icon) isn't really "large image" material
		// the way a Pokémon/move's own sprite is — `summary` suits it better
		// than `summary_large_image`, which some clients render as a big
		// banner crop. Pokémon/move images are already absolute (pokemon.com
		// URLs); everything else above is one of our own `/images/...` paths,
		// so it needs the origin prefixed on to make an absolute URL too.
		const isCustomImage = Boolean(image);
		const resolvedImage = image ? (image.startsWith('http') ? image : origin + image) : `${origin}/logo512.png`;

		// the unread-events count leads the tab title, like a notification badge (not in the og/twitter tags)
		document.title = unseenCount > 0 ? `(${unseenCount > 9 ? '9+' : unseenCount}) ${title}` : title;
		upsert('meta[name="description"]', { name: 'description', content: description });
		upsert('link[rel="canonical"]', { rel: 'canonical', href: origin + canonicalPath });
		upsert('meta[property="og:title"]', { property: 'og:title', content: title });
		upsert('meta[property="og:description"]', { property: 'og:description', content: description });
		upsert('meta[property="og:url"]', { property: 'og:url', content: origin + canonicalPath });
		upsert('meta[name="twitter:card"]', {
			name: 'twitter:card',
			content: isCustomImage ? 'summary_large_image' : 'summary',
		});
		upsert('meta[name="twitter:title"]', { name: 'twitter:title', content: title });
		upsert('meta[name="twitter:description"]', { name: 'twitter:description', content: description });
		upsert('meta[property="og:image"]', { property: 'og:image', content: resolvedImage });
		upsert('meta[name="twitter:image"]', { name: 'twitter:image', content: resolvedImage });
	}, [
		pathname,
		speciesId,
		moveId,
		typeParam,
		tabParam,
		queryType,
		queryKind,
		gamemasterPokemon,
		moves,
		pokemonReady,
		movesFetchCompleted,
		unseenCount,
	]);
};
