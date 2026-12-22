// Every top bar (Draw 2D and 3D, Inflate, Forms, Scenes) gives way in steps
// as the window narrows (Guy, s66), so it stays one row as long as it can:
//   sq1  the words beside icons go (Pick, Fit, Smooth, Plates…), icons stay
//   sq2  the units (mm, °, %) and the picked item's name go too
//   sq3  only then the fields wrap onto a row of their own
// Each step is tried in turn and the first that fits is kept.

import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Hints and spacers stretch and shrink, so they count as a little. */
const FLEX = '.cb-hint, .cb-spacer, .viewbar-title, .cb-title.muted';
const LEVELS = ['sq1', 'sq2', 'sq3'];

function margins(el: Element): number {
  const cs = getComputedStyle(el);
  return (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
}

/** Width the bar's contents need on one row, px. */
function need(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  const kids = ([...el.children] as HTMLElement[]).filter((k) => getComputedStyle(k).display !== 'none' && (k.offsetWidth > 0 || k.matches('.controlbar')));
  let sum = 0;
  for (const k of kids) {
    if (k.matches('.controlbar')) sum += need(k);
    else if (k.matches(FLEX)) sum += k.matches('.cb-spacer') ? 0 : Math.min(k.scrollWidth, 120);
    // Full width, not the squashed width flexbox may have given it.
    else sum += Math.max(k.offsetWidth, k.scrollWidth);
    sum += margins(k);
  }
  const gap = parseFloat(cs.columnGap) || 0;
  return sum + gap * Math.max(0, kids.length - 1) + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
}

export function useSqueeze<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    let busy = false;
    const fit = () => {
      if (busy) return;
      busy = true;
      row.classList.remove(...LEVELS);
      for (let lv = 0; lv <= LEVELS.length; lv++) {
        if (lv) row.classList.add(LEVELS[lv - 1]);
        if (lv === LEVELS.length || need(row) <= row.clientWidth + 0.5) break;
      }
      busy = false;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    const mo = new MutationObserver(fit);
    mo.observe(row, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  return ref;
}

/** A top bar that gives way in steps (see above). */
export function SqueezeBar({ className, children, testId }: { className: string; children: ReactNode; testId?: string }) {
  const ref = useSqueeze<HTMLDivElement>();
  return (
    <div ref={ref} className={className} data-testid={testId}>
      {children}
    </div>
  );
}
