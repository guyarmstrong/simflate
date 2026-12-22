// Shape popups (2D and 3D, Guy s66) move when dragged by their title, so
// they never sit over what is being drawn.

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

export function useDragDialog(x0: number, y0: number) {
  const [pos, setPos] = useState<[number, number] | null>(null);
  const at = pos ?? [x0, y0];
  const live = useRef(at);
  live.current = at;
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const [sx, sy] = [e.clientX, e.clientY];
    const [bx, by] = live.current;
    // Keep the title on screen so it can always be dragged back.
    const move = (ev: PointerEvent) =>
      setPos([Math.min(Math.max(bx + ev.clientX - sx, 0), window.innerWidth - 60), Math.min(Math.max(by + ev.clientY - sy, 0), window.innerHeight - 40)]);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return { style: { left: at[0], top: at[1] }, handle: { onPointerDown, className: 'drag-handle', title: 'Drag to move' } };
}

/** Popups placed by CSS (centred, Guy s67: most popups move): dragged by the
 *  title as an offset from where CSS puts them (the `translate` property adds
 *  to their own transform). The title stays on screen. */
export function useDragOffset() {
  const [d, setD] = useState<[number, number]>([0, 0]);
  const live = useRef(d);
  live.current = d;
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const [sx, sy] = [e.clientX, e.clientY];
    const [bx, by] = live.current;
    const move = (ev: PointerEvent) => {
      // How far the title may go before it leaves the window.
      const dx = Math.min(Math.max(ev.clientX - sx, -box.left - box.width + 60), window.innerWidth - box.left - 60);
      const dy = Math.min(Math.max(ev.clientY - sy, -box.top), window.innerHeight - box.top - 40);
      setD([bx + dx, by + dy]);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return { style: d[0] || d[1] ? { translate: `${d[0]}px ${d[1]}px` } : undefined, handle: { onPointerDown, className: 'drag-handle', title: 'Drag to move' } };
}
