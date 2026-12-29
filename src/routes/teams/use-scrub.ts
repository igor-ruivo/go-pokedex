import { type PointerEvent, useRef } from 'react';

/** How far a pointer goes sideways before it drags. Until then it is a tap, or a page that is being scrolled. */
const SLOP = 5;

/** A place on a timeline. */
export interface Spot {
	/** How far along it, from 0 to 1. */
	along: number;
	x: number;
	y: number;
	/** A finger or a pen, which needs more room than a mouse. */
	touch: boolean;
}

interface Scrub {
	/** Pressed and let go of in the same place. */
	onTap: (spot: Spot) => void;
	/** Exactly where the pointer is, as often as it moves. */
	onDrag: (along: number) => void;
	/** The drag is over. */
	onDrop: () => void;
	/** A mouse that isn't pressed; nothing once it has left. */
	onHover?: (spot: Spot | undefined) => void;
}

/**
 * A timeline to tap and to drag, for the element that holds the slider. A browser's own slider can't tell the two apart, moves as soon
 * as a finger that wants to scroll touches it, and only knows whole steps: it is left to the keyboard and to screen readers.
 */
export const useScrub = ({ onTap, onDrag, onDrop, onHover }: Scrub) => {
	const press = useRef<{ id: number; x: number; dragged: boolean }>(undefined);
	const spotOf = ({ currentTarget, clientX: x, clientY: y, pointerType }: PointerEvent<HTMLElement>): Spot => {
		const { left, width } = currentTarget.getBoundingClientRect();
		return { along: Math.max(0, Math.min(1, (x - left) / width)), x, y, touch: pointerType !== 'mouse' };
	};
	return {
		onPointerDown: (e: PointerEvent<HTMLElement>) => {
			if (e.button !== 0 || !e.isPrimary) return;
			// also when it is let go of somewhere else
			e.currentTarget.setPointerCapture(e.pointerId);
			press.current = { id: e.pointerId, x: e.clientX, dragged: false };
		},
		onPointerMove: (e: PointerEvent<HTMLElement>) => {
			const now = press.current;
			if (!now) {
				if (e.pointerType === 'mouse') onHover?.(spotOf(e));
				return;
			}
			if (e.pointerId !== now.id || (!now.dragged && Math.abs(e.clientX - now.x) < SLOP)) return;
			if (!now.dragged) onHover?.(undefined);
			now.dragged = true;
			onDrag(spotOf(e).along);
		},
		onPointerUp: (e: PointerEvent<HTMLElement>) => {
			const now = press.current;
			if (e.pointerId !== now?.id) return;
			press.current = undefined;
			// the keys go on from there
			if (e.pointerType === 'mouse') e.currentTarget.querySelector('input')?.focus({ preventScroll: true });
			if (now.dragged) onDrop();
			else onTap(spotOf(e));
		},
		onPointerCancel: (e: PointerEvent<HTMLElement>) => {
			const now = press.current;
			if (e.pointerId !== now?.id) return;
			press.current = undefined;
			if (now.dragged) onDrop();
		},
		onPointerLeave: () => onHover?.(undefined),
	};
};
