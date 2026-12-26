// The pointer over the lanes: moving clips along the song and to other tracks, their ends, their
// fades; with fingers also scrolling and pinching. What is held is only shown (stems-view); the
// project changes once, when it is let go, so a drag is one step to undo however long it takes.
//
// It listens on the element around all lanes: a clip that is dragged to another track is another
// element there, and the pointer must not be lost with the old one.

import type { Attachment } from 'svelte/attachments';
import { secondsPerBeat } from '../../model';
import { studio } from '../../state/studio.svelte';
import { choose, chooseEmpty, findPlaced } from './actions';
import { gridOf, movedTo, trimmedTo } from './grid';
import type { PlacedClip } from './placed';
import { stemsView, type Held } from './stems-view.svelte';
import { beatAt } from './time-view';

/** Less than this is a press that shook, px. */
const SLACK = 3;
/** This near to an edge of the window it scrolls, px, and so much a frame. */
const EDGE = 36;
const CREEP = 9;

interface Press {
	id: number;
	x: number;
	y: number;
	/** The beat under it when it was pressed. */
	beat: number;
	what: Held['what'];
	source: PlacedClip;
	trackId: string;
	moved: boolean;
	/** The last event, for when the window scrolls under a pointer that is still. */
	last: PointerEvent;
}

/** Two presses within this are one double click, ms: the browser's own go to who has the pointer. */
const TWICE = 400;

/**
 * For the element that has the lanes in it. `onput`: a clip was put somewhere, to say so. `ontwice`:
 * a double click on one.
 */
export function grabs(on: {
	put: (clipId: string) => void;
	twice: (clipId: string) => void;
}): Attachment<HTMLElement> {
	return (lanes) => {
		let last = { clipId: '', at: 0 };
		let press: Press | null = null;
		/** A finger that scrolls. */
		let pan: { id: number; x: number } | null = null;
		const fingers = new Map<number, { x: number; y: number }>();
		let creeping = 0;

		const leftEdge = () => lanes.getBoundingClientRect().left + headWidth();
		const headWidth = () => lanes.clientWidth - stemsView.time.width;
		const beatOf = (e: PointerEvent) => beatAt(stemsView.time, e.clientX - leftEdge());

		function heldAt(p: Press, e: PointerEvent): Held {
			const { clip, from, to } = p.source;
			const { meter, tempo } = studio.project;
			const by = beatOf(e) - p.beat;
			const grid = gridOf(e);
			const base = { clipId: clip.id, what: p.what, from, to, trackId: p.trackId, copy: false };
			const fades = { fadeIn: clip.fadeIn, fadeOut: clip.fadeOut };
			switch (p.what) {
				case 'move': {
					const start = movedTo(from, by, grid, meter);
					const over = document
						.elementsFromPoint(leftEdge() + 2, e.clientY)
						.map((el) => el.closest<HTMLElement>('[data-lane]')?.dataset.lane)
						.find(Boolean);
					const trackId = over ?? stemsView.held?.trackId ?? p.trackId;
					return { ...base, ...fades, from: start, to: start + to - from, trackId, copy: e.altKey };
				}
				case 'from':
				case 'to': {
					const end = p.what === 'from' ? from : to;
					return { ...base, ...fades, ...trimmedTo({ from, to }, p.what, end + by, grid, meter) };
				}
				case 'fadeIn':
				case 'fadeOut': {
					const seconds = secondsPerBeat(tempo);
					const all = (to - from) * seconds;
					const [own, other] =
						p.what === 'fadeIn' ? [clip.fadeIn, clip.fadeOut] : [clip.fadeOut, clip.fadeIn];
					const wanted = own + (p.what === 'fadeIn' ? by : -by) * seconds;
					const next = Math.max(0, Math.min(all - other, wanted));
					// so close to the end it is meant to be none
					return { ...base, ...fades, [p.what]: next < 0.012 ? 0 : next };
				}
			}
		}

		function show(e: PointerEvent) {
			if (press) stemsView.held = heldAt(press, e);
		}

		/** Near the edge the song goes on moving, also under a pointer that is still. */
		function creep() {
			creeping = 0;
			if (!press?.moved || press.what === 'fadeIn' || press.what === 'fadeOut') return;
			const x = press.last.clientX - leftEdge();
			const { width } = stemsView.time;
			const by = x < EDGE ? -CREEP : x > width - EDGE ? CREEP : 0;
			if (!by) return;
			stemsView.pan(by);
			show(press.last);
			creeping = requestAnimationFrame(creep);
		}

		function put(held: Held) {
			const { edits } = studio;
			const { clipId, from, to } = held;
			switch (held.what) {
				case 'move':
					if (held.copy) {
						const id = edits.copyClip(clipId, from, held.trackId);
						if (id) choose(id);
					} else edits.moveClip(clipId, from, held.trackId);
					break;
				case 'from':
				case 'to':
					edits.trimClip(clipId, from, to);
					break;
				default:
					edits.setClipFades(clipId, { fadeIn: held.fadeIn, fadeOut: held.fadeOut });
			}
			edits.end();
			on.put(studio.view.clipId ?? clipId);
		}

		function letGo() {
			press = null;
			stemsView.held = null;
			cancelAnimationFrame(creeping);
			creeping = 0;
		}

		function down(e: PointerEvent) {
			const target = e.target as Element;
			const lane = target.closest<HTMLElement>('[data-lane]');
			if (!lane) return;
			if (e.pointerType === 'touch') {
				fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
				if (fingers.size === 2) {
					letGo();
					pan = null;
					return;
				}
			}
			if (press || e.button !== 0 || (e.ctrlKey && e.pointerType === 'mouse' && isRightClick(e)))
				return;
			const grip = target.closest<HTMLElement>('[data-grab]');
			const clipId = target.closest<HTMLElement>('[data-clip]')?.dataset.clip ?? null;
			// the keys on a clip do their own work
			if (clipId && !grip) return;
			const found = findPlaced(clipId);
			if (!grip || !found) {
				empty(lane.dataset.lane!, e);
				if (e.pointerType === 'touch') pan = { id: e.pointerId, x: e.clientX };
				return;
			}
			const was = studio.view.clipId;
			choose(clipId!);
			if (!studio.canEdit) return;
			// a finger on a clip that isn't chosen scrolls; the next one holds it
			if (e.pointerType === 'touch' && was !== clipId) {
				pan = { id: e.pointerId, x: e.clientX };
				return;
			}
			press = {
				id: e.pointerId,
				x: e.clientX,
				y: e.clientY,
				beat: beatOf(e),
				what: grip.dataset.grab as Held['what'],
				source: found.placed,
				trackId: found.trackId,
				moved: false,
				last: e
			};
			lanes.setPointerCapture(e.pointerId);
			// Safari gives a button no focus for a press; where the browser does, its ring stays away
			const body = lanes.querySelector<HTMLElement>(
				`[data-clip="${CSS.escape(clipId!)}"] [data-grab="move"]`
			);
			setTimeout(() => {
				if (body && document.activeElement !== body) body.focus({ preventScroll: true });
			});
		}

		/** A press where there is no clip: the track there, and its section. */
		function empty(trackId: string, e: PointerEvent) {
			const beat = beatOf(e);
			const i = studio.starts.findLastIndex((s) => s <= beat);
			chooseEmpty(trackId, studio.project.sections[i]?.id ?? null, e.shiftKey);
		}

		function move(e: PointerEvent) {
			const finger = fingers.get(e.pointerId);
			if (finger && fingers.size === 2) return pinch(e, finger);
			if (pan?.id === e.pointerId) {
				stemsView.pan(pan.x - e.clientX);
				pan.x = e.clientX;
				return;
			}
			if (press?.id !== e.pointerId) return;
			if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLACK) return;
			press.moved = true;
			press.last = e;
			show(e);
			creeping ||= requestAnimationFrame(creep);
		}

		function pinch(e: PointerEvent, finger: { x: number; y: number }) {
			const other = [...fingers].find(([id]) => id !== e.pointerId)![1];
			const apart = (p: { x: number; y: number }) =>
				Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
			const now = { x: e.clientX, y: e.clientY };
			stemsView.zoom(apart(now) / apart(finger), (now.x + other.x) / 2 - leftEdge());
			stemsView.pan((finger.x - now.x) / 2);
			fingers.set(e.pointerId, now);
		}

		function up(e: PointerEvent) {
			fingers.delete(e.pointerId);
			if (pan?.id === e.pointerId) pan = null;
			if (press?.id !== e.pointerId) return;
			const { moved, what, source } = press;
			const held = moved ? heldAt(press, e) : null;
			letGo();
			if (held) return put(held);
			if (what !== 'move') return;
			const clipId = source.clip.id;
			const twice = last.clipId === clipId && e.timeStamp - last.at < TWICE;
			last = { clipId: twice ? '' : clipId, at: e.timeStamp };
			if (twice) on.twice(clipId);
		}

		function stop(e: PointerEvent) {
			fingers.delete(e.pointerId);
			if (pan?.id === e.pointerId) pan = null;
			if (press?.id === e.pointerId) letGo();
		}

		/** Escape puts it back; Shift, Ctrl and Alt count at once, not with the next move. */
		function key(e: KeyboardEvent) {
			if (!press?.moved) return;
			if (e.key === 'Escape' && e.type === 'keydown') {
				e.preventDefault();
				e.stopPropagation();
				letGo();
			} else if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
				const { shiftKey, ctrlKey, altKey, metaKey } = e;
				const { clientX, clientY } = press.last;
				show({ shiftKey, ctrlKey, altKey, metaKey, clientX, clientY } as PointerEvent);
			}
		}

		const options = { capture: true };
		lanes.addEventListener('pointerdown', down);
		lanes.addEventListener('pointermove', move);
		lanes.addEventListener('pointerup', up);
		lanes.addEventListener('pointercancel', stop);
		addEventListener('keydown', key, options);
		addEventListener('keyup', key, options);
		return () => {
			letGo();
			lanes.removeEventListener('pointerdown', down);
			lanes.removeEventListener('pointermove', move);
			lanes.removeEventListener('pointerup', up);
			lanes.removeEventListener('pointercancel', stop);
			removeEventListener('keydown', key, options);
			removeEventListener('keyup', key, options);
		};
	};
}

/** Ctrl and a click are the menu on a Mac. */
const isRightClick = (e: PointerEvent) => e.ctrlKey && /mac/i.test(navigator.platform);
