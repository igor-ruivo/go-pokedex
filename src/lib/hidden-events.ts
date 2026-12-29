import type { IPostEntry } from '../DTOs/INews';

/** News posts that are left out of the whole site, by the last part of their address: there is nothing to play in them. */
const HIDDEN_POSTS = new Set([
	'2026_ana_blue', // an airline's Pokémon jet, "live" until August 2027
]);

/** The posts to show. One post can be several events (`…-0`, `…-1`): they are all left out with it. */
export const withoutHiddenEvents = (posts: Array<IPostEntry>): Array<IPostEntry> =>
	posts.filter((post) => !HIDDEN_POSTS.has(post?.id.replace(/-\d+$/, '')));
