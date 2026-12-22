// Picking an Endless dome and the lighting that goes with it (s76, Guy). Shared by the
// Environment tab and the AI tools, so both follow the same rules.

import { useRender, type RenderSettings } from './renderStore';
import { allStudios, studioById } from './studio';
import { ENDLESS_DOMES, domeFits, endlessDomeFor } from './endless';

/** Endless on: the dome last on screen (or the one the HDRI goes with, else the Night sky). */
export function setEndless(on: boolean) {
  const r = useRender.getState();
  if (!on) return leaveEndless();
  if (!r.endless) r.set({ endlessBefore: { studio: r.studio, angle: r.angle, height: r.height, exposure: r.exposure, softness: r.softness, warmth: r.warmth } });
  const def = studioById(r.studio);
  const dome = ENDLESS_DOMES.find((d) => d.id === r.endlessDome) ?? ENDLESS_DOMES.find((d) => domeFits(d, def)) ?? ENDLESS_DOMES.find((d) => d.id === 'night') ?? ENDLESS_DOMES[0];
  pickDome(dome.id);
}

/** Endless off (s76, Guy): its props go with it (state/endlessPack.ts) and the lighting goes
 *  back to what it was before Endless was picked; `patch` (e.g. another background) with it. */
export function leaveEndless(patch: Partial<RenderSettings> = {}) {
  const r = useRender.getState();
  if (!r.endless) return r.set(patch);
  r.set({ endless: false, ...(r.endlessBefore ?? {}), endlessBefore: undefined, ...patch });
}

/** Another dome, and lighting that goes with it (s76, Guy): the HDRI on screen if it
 *  already does, else the one last used with this dome, else its first. */
export function pickDome(id: string) {
  const r = useRender.getState();
  if (!r.endless) r.set({ endlessBefore: { studio: r.studio, angle: r.angle, height: r.height, exposure: r.exposure, softness: r.softness, warmth: r.warmth } });
  const dome = ENDLESS_DOMES.find((d) => d.id === id);
  if (!dome) return;
  const all = allStudios();
  const keep = domeFits(dome, studioById(r.studio)) ? r.studio : undefined;
  const last = all.find((s) => s.id === r.endlessHdri?.[id] && domeFits(dome, s))?.id;
  const first = all.find((s) => domeFits(dome, s))?.id;
  const studio = keep ?? last ?? first ?? r.studio;
  r.set({ endless: true, endlessDome: id, ...(studio !== r.studio ? { studio } : {}) });
}

// Each dome remembers the last HDRI picked with it (one that goes with it).
useRender.subscribe((r, prev) => {
  if (!r.endless || (r.studio === prev.studio && r.endlessDome === prev.endlessDome)) return;
  const dome = endlessDomeFor(studioById(r.studio), 0, r.endlessDome);
  if (dome && domeFits(dome, studioById(r.studio)) && r.endlessHdri?.[dome.id] !== r.studio) r.set({ endlessHdri: { ...r.endlessHdri, [dome.id]: r.studio } });
});
