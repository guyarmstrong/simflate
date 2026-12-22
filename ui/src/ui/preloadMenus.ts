// Scenes' menus made ready in the background (s77, Guy): the material balls and the
// lighting list's chrome balls are drawn while nobody is using Simflate, so the
// first visit to Scenes shows them at once. Only pictures for the menus: no lighting
// or scene is built ahead (the first scene may come from an import or a form).
// One picture at a time, and only after 3 s without a click, key or inflation.

import { LIBRARY } from '../viewer/matLibrary';
import { libPreview } from '../viewer/finishPreview';
import { studioPreview } from '../viewer/studioPreview';
import { allStudios } from '../viewer/studio';
import { useSim } from '../sim/simStore';

const QUIET_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function preloadMenus() {
  let lastInput = performance.now();
  const touch = () => void (lastInput = performance.now());
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
  for (const ev of events) window.addEventListener(ev, touch, { capture: true, passive: true });
  const busy = () => {
    const s = useSim.getState().status;
    return s === 'running' || s === 'meshing';
  };
  const quiet = () => performance.now() - lastInput > QUIET_MS && !busy() && document.visibilityState === 'visible';
  const jobs: (() => Promise<unknown>)[] = [
    // The lighting list first (each reads a whole HDRI; kept once drawn, its HDRI let go).
    ...allStudios().map((d) => () => studioPreview(d, true)),
    // Then the material balls (kept on this computer once drawn: quick after the first time).
    ...LIBRARY.map((m) => () => libPreview({ id: m.id })),
  ];
  void (async () => {
    await sleep(QUIET_MS);
    while (jobs.length) {
      if (!quiet()) {
        await sleep(500);
        continue;
      }
      await jobs.shift()!().catch(() => undefined);
      // A breath between pictures so a click never waits long.
      await sleep(30);
    }
    for (const ev of events) window.removeEventListener(ev, touch, { capture: true });
  })();
}
