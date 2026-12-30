import { idbEntries, idbSet } from './idb-store';

// important: changing these will invalidate the consumer's browser cache.
export enum ConfigKeys {
	DefaultTheme,
	LastShownImageIndex,
	BrowserCachedImages,
	LastListType,
	SearchInputText,
	ShowFamilyTree,
	ControlPanelCollapsed,
	AttackIV,
	DefenseIV,
	HPIV,
	LevelCap,
	GridScrollY,
	TopPokemonInSearchString,
	TrashString,
	Language,
	GameLanguage,
	LastLeague,
	// no longer used (the sprite source setting is gone), but the keys are numbered: removing one would move every key after it
	ImageSource,
	ShowEntries,
	Shadow,
	Mega,
	TrashGreat,
	TrashUltra,
	TrashMaster,
	ExceptGreat,
	ExceptUltra,
	TrashTop,
	TrashCP,
	ShowMega,
	ShowShadow,
	ShowXL,
	Type1,
	Type2,
	TrashRaid,
	ExpandedRocket,
	SeenEvents,
	ExpandedEgg,
	ExpandedArea,
	ExpandedEvent,
	ExpandedRaidDate,
	ExpandedRaidTier,
	ExpandedSpawnDate,
	RaidMetric,
	RaidWeather,
	RaidPartySize,
	RaidFriendship,
	RaidMegaBoostType,
	RaidMegaLevel,
	InstallPromptDismissed,
	BestBuddy,
	TrashKeepForTrade,
	MassDeleteMode,
	TrashKeepFavorite,
	TrashKeepTagged,
	TrashKeepLegendary,
	TrashKeepMythical,
	TrashKeepUltraBeast,
	TrashKeepMegaEvolvable,
	TrashKeepShadow,
	TrashWhitelist,
	MassDeleteControlsCollapsed,
	MassDeleteWhitelistCollapsed,
	TradeOnlyLowIv,
	/** No longer written/read — the Trade tab's CP cap merged into TrashCP
	 *  (one shared "never delete/suggest at or above this CP" setting across
	 *  all three tabs). Left in place, not deleted, so every later member
	 *  here keeps its existing numeric value — removing an entry would shift
	 *  every persisted key after it. */
	TradeCP,
	BadIvSkipShadowAnalysis,
	TrashKeepDynamax,
	TrashKeepFusion,
	TrashKeepGigantamax,
	TrashKeepBackground,
	TrashKeepShiny,
	TrashKeepCostume,
	BadIvSimplifiedMode,
	TrashSimplifiedMode,
	TrashKeepSpecialBackground,
	/** JSON-encoded array of extra (non great/ultra/master) league ids the
	 *  player had opted into seeing. No longer used (the visibility filter was removed); kept so
	 *  the enum's numeric values stay stable. */
	VisibleExtraLeagues,
	/** JSON-encoded `Record<leagueId, number>` — one Mass Delete rank-cutoff
	 *  knob value per extra league the player has made visible. */
	TrashExtraLeagues,
	/** Non-perfect-IVs tab only — see `findBadIvCarveOuts`'s own
	 *  `preserveMegaIvs` doc comment. */
	PreserveMegaIvs,
	/** Superseded by `ConsiderSmallCapSpreads` (the opposite default); kept so the enum's numeric values stay stable. */
	IgnoreSmallCapSpreads,
	/** Non-perfect-IVs tab only — also protect the rank-1 spreads of the cups whose CP cap is below Great League's (500). Off by default. */
	ConsiderSmallCapSpreads,
	/** Battle simulator: Fast Moves by themselves. On unless it was turned off. */
	AutoAttack,
	/** Battle simulator: JSON-encoded `{ won, lost }`, the battles the player has fought to the end. */
	BattleRecord,
	/** Battle simulator: JSON-encoded, who the player last fought with in each league (see team-memory.ts). */
	LastFought,
}

// A storage read/write can throw for reasons that have nothing to do with
// this app's own logic being wrong — the origin's quota is full, Safari
// private-mode blocks storage entirely, a browser extension interferes, etc.
// None of what's stored here is essential — every caller already has a
// sensible in-memory default — so failing silently and carrying on beats
// crashing the app over a lost preference, every time.
const safeStorageOp = <T>(op: () => T, fallback: T): T => {
	try {
		return op();
	} catch {
		return fallback;
	}
};

// Persistent settings live in IndexedDB, one record per setting (`cfg:<key>`, so two tabs changing different settings never
// overwrite each other), but are read synchronously by dozens of `useState` initializers. So they are all loaded into this map once,
// before the app renders (`hydrateConfigs`), and every write goes to the map first and through to IndexedDB after.
const CONFIG_PREFIX = 'cfg:';
const persistentValues = new Map<string, string>();

// The page needs the theme before its first paint (index.html's inline script, which can't wait for IndexedDB), so the theme
// is also kept in localStorage — the one setting that is.
const MIRRORED_IN_LOCAL_STORAGE = new Set<string>([ConfigKeys.DefaultTheme.toString()]);

export const readSessionValue = (key: ConfigKeys) => {
	return safeStorageOp(() => sessionStorage.getItem(key.toString()), null);
};

export const readPersistentValue = (key: ConfigKeys) => persistentValues.get(key.toString()) ?? null;

export const writeSessionValue = (key: ConfigKeys, value: string) => {
	safeStorageOp(() => sessionStorage.setItem(key.toString(), value), undefined);
};

export const writePersistentValue = (key: ConfigKeys, value: string) => {
	const name = key.toString();
	if (MIRRORED_IN_LOCAL_STORAGE.has(name)) safeStorageOp(() => localStorage.setItem(name, value), undefined);
	// effects write the current value on every mount; only an actual change is worth a write
	if (persistentValues.get(name) === value) return;
	persistentValues.set(name, value);
	void idbSet(CONFIG_PREFIX + name, value).catch(() => undefined);
};

/** Loads every saved setting. Awaited at startup, before anything that reads a setting runs. */
export const hydrateConfigs = async (): Promise<void> => {
	try {
		for (const [key, value] of await idbEntries<unknown>(CONFIG_PREFIX)) {
			if (typeof value === 'string') persistentValues.set(key.slice(CONFIG_PREFIX.length), value);
		}
	} catch {
		// unreadable — every setting starts at its default
	}
};
