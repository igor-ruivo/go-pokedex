import { type ReactNode, type RefObject, useEffect, useState } from 'react';

const KEYS = ['action', 'louder', 'quieter', 'side', 'camera'] as const;

/**
 * The phone a battle is seen on: the front of an iPhone 18 Pro Max, to its measures (see battle.css). On a phone's own screen there is
 * no need for another one around it, and only what it shows is left.
 */
export const PhoneFrame = ({
	lobby = false,
	live = false,
	frameRef,
	children,
}: {
	/** It shows who is about to fight, not a battle. */
	lobby?: boolean;
	/** A battle is being played: on a phone it takes the whole screen. */
	live?: boolean;
	frameRef?: RefObject<HTMLDivElement | null>;
	children: ReactNode;
}) => (
	<div
		className='r-bt-phone'
		data-lobby={lobby ? '' : undefined}
		data-live={live ? '' : undefined}
		{...(frameRef ? { ref: frameRef } : {})}
	>
		<span className='r-bt-rim' aria-hidden='true'>
			<i data-side={0} />
			<i data-side={1} />
		</span>
		{KEYS.map((key) => (
			<i key={key} data-key={key} aria-hidden='true' />
		))}
		<div className='r-bt-screen'>
			{children}
			<StatusBar />
		</div>
	</div>
);

/** The time as a phone writes it: the hours the way this browser counts them, without AM or PM. */
const timeNow = () => {
	const parts = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).formatToParts();
	const of = (type: 'hour' | 'minute') => parts.find((part) => part.type === type)?.value ?? '';
	return `${of('hour')}:${of('minute')}`;
};
/** The phone's clock: right to the second, also after the computer has been asleep. */
const Clock = () => {
	const [time, setTime] = useState(timeNow);
	useEffect(() => {
		let timer = 0;
		const tick = () => {
			setTime(timeNow());
			timer = window.setTimeout(tick, 1000 - (Date.now() % 1000));
		};
		tick();
		return () => window.clearTimeout(timer);
	}, []);
	return <b>{time}</b>;
};

/** What the phone itself shows at the top, over whatever is on its screen. */
const StatusBar = () => (
	<div className='r-bt-status' aria-hidden='true'>
		<Clock />
		<svg viewBox='0 0 78 14'>
			<path d='M0 9.4h3.2V13H0zM4.8 7h3.2v6H4.8zM9.6 4.2h3.2V13H9.6zM14.4 1h3.2v12h-3.2z' />
			<path d='M32.5 1.2c2.9 0 5.6 1.1 7.6 3l-1.6 1.7a8.7 8.7 0 0 0-12 0l-1.6-1.7a11 11 0 0 1 7.6-3Zm0 4c1.8 0 3.5.7 4.8 1.9l-1.6 1.7a4.7 4.7 0 0 0-6.4 0l-1.6-1.7a7 7 0 0 1 4.8-1.9Zm0 4c.8 0 1.5.3 2 .8l-2 2.1-2-2.1c.5-.5 1.2-.8 2-.8Z' />
			<path
				d='M51.5.8h18a3.6 3.6 0 0 1 3.6 3.6v5.2a3.6 3.6 0 0 1-3.6 3.6h-18a3.6 3.6 0 0 1-3.6-3.6V4.4A3.6 3.6 0 0 1 51.5.8Zm0 1.2a2.4 2.4 0 0 0-2.4 2.4v5.2a2.4 2.4 0 0 0 2.4 2.4h18a2.4 2.4 0 0 0 2.4-2.4V4.4a2.4 2.4 0 0 0-2.4-2.4ZM74.3 5v4c.9-.3 1.5-1.1 1.5-2s-.6-1.7-1.5-2Z'
				fillRule='evenodd'
			/>
			<rect x='50.2' y='3.1' width='20.6' height='7.8' rx='1.9' />
		</svg>
	</div>
);
