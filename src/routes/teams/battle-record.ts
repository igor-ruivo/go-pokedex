import { useCallback, useState } from 'react';

import type { Winner } from '../../lib/battle-sim';
import { ConfigKeys, readPersistentValue, writePersistentValue } from '../../utils/persistent-configs-handler';

/** The battles the player has fought to the end, kept in the browser. */
export interface BattleRecord {
	won: number;
	lost: number;
}

const NONE: BattleRecord = { won: 0, lost: 0 };

export const parseRecord = (raw: string | null): BattleRecord => {
	try {
		const { won, lost } = (JSON.parse(raw ?? '') ?? {}) as Partial<BattleRecord>;
		const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
		return isCount(won) && isCount(lost) ? { won, lost } : NONE;
	} catch {
		return NONE;
	}
};

const read = () => parseRecord(readPersistentValue(ConfigKeys.BattleRecord));

export const useBattleRecord = () => {
	const [record, setRecord] = useState(read);
	/** What was there before the last reset, until the next battle: it can be put back. */
	const [undo, setUndo] = useState<BattleRecord>();
	const save = useCallback((next: BattleRecord, before?: BattleRecord) => {
		writePersistentValue(ConfigKeys.BattleRecord, JSON.stringify(next));
		setRecord(next);
		setUndo(before);
	}, []);
	/** A draw is neither. */
	const count = useCallback(
		(winner: Winner) => {
			if (winner === null) return;
			const { won, lost } = read();
			save(winner === 0 ? { won: won + 1, lost } : { won, lost: lost + 1 });
		},
		[save]
	);
	const reset = useCallback(() => save(NONE, read()), [save]);
	return { record, count, reset, undo: undo && (() => save(undo)) };
};
