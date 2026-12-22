// Draw-in correction (session 55, Guy): a mode with three states.
//  - Greyed: nothing to correct from yet. It unlocks once a run of this
//    drawing, with these settings, has stopped or settled.
//  - Off, ready: turning it on takes the frame on screen as the aim (its
//    height; the settled form if that's where the run ended), then loops:
//    measure, move the corrected copy, re-inflate to that height, until the
//    edge lands on the drawing.
//  - On: settings, the drawing, Inflate and undo are locked (turn it off to
//    change anything). The loop itself runs until the edge is within 0.5 mm
//    (at most 10 runs, fewer if it stops getting closer): no "keep going".
//    Turning it off ends the correction; turning it on again needs a new
//    stopped or settled run.
// While a loop runs, appHooks.drawInBusy holds everything else.

import { create } from 'zustand';
import { useApp } from '../state/store';
import { sim, useSim } from './simStore';
import { drawInPass, settingsKey } from '../model/drawIn';
import { seamMoveFromRun } from './drawInMeasure';
import { startRun } from '../mcp/tools';
import { appHooks } from '../mcp/hooks';
import { roleOf, worldContours, type Shape } from '../model/shapes';
import { polylinesCrossing, selfCrossing, type Vec2 } from '../model/geometry';

export interface DrawInRead {
  /** e.g. "Measuring", "Correcting", "Done", "As close as it gets", "Stopped". */
  status: string;
  /** mm high it corrects at; null: the settled form. */
  heightMm: number | null;
  pass?: number;
  of?: number;
  /** Edge off the drawing, mm: on average and at worst. */
  meanMm?: number;
  worstMm?: number;
}

interface DrawInState {
  /** In the mode (the switch on). */
  on: boolean;
  /** Height (mm) each run is corrected at; null: the settled form. */
  aimMm: number | null;
  busy: boolean;
  /** The readout in the key (Guy, s55): what it's doing and how close it is. */
  read: DrawInRead | null;
  stopAsked: boolean;
  /** The drawing and settings the last run started with, and how it ended. */
  ran: { shapes: Shape[]; key: string } | null;
  endedBy: 'solver' | 'hand' | null;
  /** Stopped on an overlap: the yellow and red lines and the key stay in
   *  Inflate (as Draw shows them) until the next run starts. */
  showLines: boolean;
  /** Where the corrected outline overlaps (drawing mm): red circles in Inflate, as in Draw. */
  overlapAt: Vec2[];
}

export const useDrawIn = create<DrawInState>(() => ({ on: false, aimMm: null, busy: false, read: null, stopAsked: false, ran: null, endedBy: null, showLines: false, overlapAt: [] }));

const keyNow = () => settingsKey(useApp.getState().settings as unknown as Record<string, unknown>);
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Why the switch can't be turned on now, or null when it can. */
export function drawInBlocked(): string | null {
  const s = useSim.getState();
  const d = useDrawIn.getState();
  const a = useApp.getState();
  if (s.source !== 'live' || !s.mesh || s.frames.length < 2 || !d.ran) return 'Inflate the drawing first, stop at the frame you want (or let it settle), then turn this on.';
  if (s.reference) return 'The Reference solver keeps its own mesh: inflate on Fast or Balanced to correct draw-in.';
  if (s.status !== 'settled' && s.status !== 'paused') return 'Stop the run at the frame you want (or let it settle), then turn this on.';
  // Same drawing by what is drawn, not by which copy of the list it is: a New
  // file or a store update can hand over an equal copy (Guy, s61: a false
  // "drawing changed" after a New file).
  if (d.ran.shapes !== a.shapes && JSON.stringify(d.ran.shapes) !== JSON.stringify(a.shapes)) return 'The drawing changed since the run: inflate it again first.';
  if (d.ran.key !== keyNow()) return 'The settings changed since the run: inflate again first.';
  return null;
}

/** Locked while in the mode: say so (once a second at most). */
let toastAt = 0;
export function drawInLockedToast() {
  if (Date.now() - toastAt < 1000) return;
  toastAt = Date.now();
  useApp.getState().showToast(useDrawIn.getState().busy ? 'Draw-in correction is running: press Stop correcting first.' : 'Correct draw-in is on: turn it off to change the drawing or settings.');
}

/** Turn the mode on at the frame on screen and start correcting. */
export function startDrawIn(o: DrawInOpts = {}) {
  const why = drawInBlocked();
  if (why) throw new Error(why);
  const s = useSim.getState();
  const last = s.frames.length - 1;
  const at = Math.max(1, Math.min(last, s.current));
  const settled = at === last && useDrawIn.getState().endedBy === 'solver';
  const aimMm = settled ? null : s.infos[at]?.heightMm ?? null;
  useDrawIn.setState({ on: true, aimMm, read: null, showLines: false, overlapAt: [] });
  appHooks.drawInOn = true;
  return runDrawIn({ ...o, firstAt: at });
}

/** Leave the mode: a loop running stops, the corrected copy stays. */
export function endDrawIn() {
  if (useDrawIn.getState().busy) stopDrawIn();
  appHooks.drawInOn = false;
  // Ending it ends that run too: turning it on again needs a new run.
  useDrawIn.setState({ on: false, read: null, aimMm: null, ran: null });
}

/** Stop the loop now: the corrected outline so far stays. */
export function stopDrawIn() {
  if (!useDrawIn.getState().busy) return;
  useDrawIn.setState({ stopAsked: true });
  stoppedByHand = true;
  sim.stop();
}

export interface DrawInOpts {
  passes?: number;
  /** Stop once the edge is this close (mm); 0 = always do every pass. */
  untilMm?: number;
  sigma?: number;
  gain?: number;
  waitEachS?: number;
  /** Frame of the run on screen to measure first (default: the aim). */
  firstAt?: number;
}

/** The frame of the run that matches the aim: nearest its height, or the last. */
function aimFrame(): number {
  const s = useSim.getState();
  const aim = useDrawIn.getState().aimMm;
  const last = s.frames.length - 1;
  if (aim == null) return last;
  let best = last;
  let bd = Infinity;
  for (let i = 1; i <= last; i++) {
    const d = Math.abs((s.infos[i]?.heightMm ?? 0) - aim);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Wait for the run: until it reaches the aim height (then stop it), or settles. */
async function runToAim(seconds: number) {
  const t0 = Date.now();
  const aim = useDrawIn.getState().aimMm;
  for (;;) {
    await new Promise((r) => setTimeout(r, 100));
    const s = useSim.getState();
    if (useDrawIn.getState().stopAsked) return;
    if (s.status !== 'running' && s.status !== 'meshing' && s.status !== 'paused') return;
    const h = s.infos[s.infos.length - 1]?.heightMm ?? 0;
    if ((aim != null && h >= aim) || Date.now() - t0 > seconds * 1000) {
      reachedAim = true;
      sim.stop();
      return;
    }
  }
}

/** Does the corrected outline overlap (itself, another copy or the drawing)?
 *  Says so with the shapes' own names (the first case found) and where each
 *  overlap is; null if it's clear. */
export function copyOverlap(shapes: Shape[]): { msg: string; at: Vec2[]; shapeId: string } | null {
  const isCopy = (x: Shape) => !!x.drawIn && !x.drawIn.ghost;
  const loops: { s: Shape; pts: Vec2[] }[] = [];
  for (const x of shapes) {
    if (roleOf(x) !== 'outline' || x.hidden) continue;
    for (const c of worldContours(x)) if (c.closed && c.pts.length > 2) loops.push({ s: x, pts: c.pts });
  }
  let first: { msg: string; shapeId: string } | null = null;
  const at: Vec2[] = [];
  for (let i = 0; i < loops.length; i++) {
    const a = loops[i];
    if (isCopy(a.s)) {
      const p = selfCrossing(a.pts, true);
      if (p) {
        at.push(p);
        first ??= { msg: `${a.s.name} crosses itself`, shapeId: a.s.id };
      }
    }
    for (let j = i + 1; j < loops.length; j++) {
      const b = loops[j];
      if (!isCopy(a.s) && !isCopy(b.s)) continue;
      const p = polylinesCrossing(a.pts, true, b.pts, true);
      if (!p) continue;
      at.push(p);
      first ??= { msg: a.s.id === b.s.id ? `parts of ${a.s.name} touch` : `${a.s.name} and ${b.s.name} touch`, shapeId: isCopy(a.s) ? a.s.id : b.s.id };
    }
  }
  return first ? { ...first, at } : null;
}

export async function runDrawIn(o: DrawInOpts = {}) {
  if (useDrawIn.getState().busy) throw new Error('A draw-in correction is already running.');
  if (!useDrawIn.getState().on) throw new Error('Correct draw-in is off: turn it on at the frame you want first.');
  const n = Math.max(1, Math.min(12, Math.round(o.passes ?? 10)));
  const until = o.untilMm ?? 0.5;
  const rows: Record<string, unknown>[] = [];
  const aim = useDrawIn.getState().aimMm;
  useDrawIn.setState({ busy: true, read: { status: 'Measuring', heightMm: aim == null ? null : r1(aim) }, stopAsked: false });
  appHooks.drawInBusy = true;
  let first = o.firstAt;
  let best = Infinity;
  let stalls = 0;
  let stalled = false;
  // Step size: full at first; halved each time a pass lands further off than
  // the one before (a U's free arms overshoot at full steps, s55 test:
  // full 9.8 → 13.6 mm, half 12.3 → 7.2 → 4.4 mm).
  let gain = o.gain ?? 1;
  let prev = Infinity;
  let overlap: string | null = null;
  let clash: { msg: string; at: Vec2[]; shapeId: string } | null = null;
  try {
    for (let k = 0; k < n; k++) {
      const st = useApp.getState();
      const seam = seamMoveFromRun(st.shapes, first ?? aimFrame());
      first = undefined;
      const hadCopy = st.shapes.some((s) => s.drawIn && !s.drawIn.ghost);
      let r = drawInPass(st.shapes, seam, keyNow(), { sigma: o.sigma, gain });
      let halved = false;
      if (hadCopy && r.meanOff > prev && gain > 0.2) {
        gain /= 2;
        halved = true;
        r = drawInPass(st.shapes, seam, keyNow(), { sigma: o.sigma, gain });
      }
      prev = r.meanOff;
      if (hadCopy && until > 0 && r.offBy <= until) break;
      // Not getting closer (ripples, a corner it can't open further): stop.
      // Judged on the average: the worst point jumps ±0.4 mm run to run (s55 test).
      if (hadCopy && until > 0) {
        if (halved) stalls = 0; // a smaller step gets its chance
        else if (r.meanOff > best - 0.05) stalls += 1;
        else stalls = 0;
        if (stalls >= 2) {
          stalled = true;
          break;
        }
      }
      best = Math.min(best, r.meanOff);
      appHooks.drawInWriting = true;
      try {
        st.commit(r.shapes);
      } finally {
        appHooks.drawInWriting = false;
      }
      // The corrected outline stays as accurate as measured (Guy): if it now
      // overlaps it can't be inflated, so stop and say so.
      const c = copyOverlap(r.shapes);
      if (c) {
        clash = c;
        // Two lines at most (Guy): what touches, what to do, how far in it was.
        overlap = `Stopped: ${c.msg}. Space out the originals and inflate again (edge was ${r1(r.meanOff)} mm in, ${r1(r.offBy)} at worst).`;
        rows.push({ pass: k + 1, off_by_mm: r.offBy, mean_off_mm: r.meanOff, overlap: c.msg });
        break;
      }
      const row: Record<string, unknown> = { pass: k + 1, off_by_mm: r.offBy, mean_off_mm: r.meanOff, moved_mm: r.moved, step: gain, fit_mm: seam.fit };
      rows.push(row);
      useDrawIn.setState({ read: { status: 'Correcting', heightMm: aim == null ? null : r1(aim), pass: k + 1, of: n, meanMm: r1(r.meanOff), worstMm: r1(r.offBy) } });
      await startRun();
      await runToAim(Math.min(900, o.waitEachS ?? 120));
      row.run = `${useSim.getState().frames.length} frames`;
      if (useDrawIn.getState().stopAsked) break;
    }
    const st = useApp.getState();
    const stopped = useDrawIn.getState().stopAsked;
    let left = { offBy: NaN, meanOff: NaN };
    try {
      left = drawInPass(st.shapes, seamMoveFromRun(st.shapes, aimFrame()), '', { sigma: o.sigma, gain: 0 });
    } catch {
      /* stopped before the run had frames */
    }
    if (overlap) {
      // A warning that asks you to act (Guy): it stays until closed, with the way back.
      const c = clash!;
      useApp.getState().showToast(
        overlap,
        {
          label: 'Back to drawing',
          run: () => {
            // Just back to the drawing, all of it in view (Guy: a close zoom could confuse).
            const app = useApp.getState();
            app.showToast(null);
            app.setMode('shape');
            setTimeout(() => void import('../ui/FitViewButton').then((m) => m.fitView()), 150);
          },
        },
        600000,
      );
      // Nothing more it can do until the drawing changes: leave the mode so it can be edited (Guy).
      appHooks.drawInOn = false;
      // The panel sees the new (overlapping) copy a moment later: don't let it
      // re-run the drawing then (it would inflate only the parts that don't overlap).
      appHooks.holdRerunUntil = Date.now() + 2000;
      useDrawIn.setState({ on: false, read: null, aimMm: null, ran: null, showLines: true, overlapAt: c.at });
      return { aim_height_mm: aim, rows, overlap };
    }
    const status = stopped ? 'Stopped' : stalled ? 'As close as it gets' : 'Done';
    const fin = Number.isFinite(left.offBy);
    useDrawIn.setState({ read: { status, heightMm: aim == null ? null : r1(aim), ...(fin ? { meanMm: r1(left.meanOff), worstMm: r1(left.offBy) } : {}) } });
    if (Number.isFinite(left.offBy)) useSim.getState().setCurrent(aimFrame());
    return { aim_height_mm: aim, rows, ...(stalled ? { stopped_getting_closer: true } : {}), now_off_by_mm: left.offBy, now_mean_off_mm: left.meanOff, ...(stopped ? { stopped: true } : {}) };
  } catch (e) {
    useDrawIn.setState({ read: { status: 'Stopped', heightMm: aim == null ? null : r1(aim) } });
    useApp.getState().showToast(e instanceof Error ? e.message : String(e));
    throw e;
  } finally {
    appHooks.drawInBusy = false;
    useDrawIn.setState({ busy: false, stopAsked: false });
  }
}

/** Stop pressed on a run: it ends, but by hand (the aim is the frame, not the settled form). */
let stoppedByHand = false;
/** The loop stopped the run at the aim height itself. */
let reachedAim = false;
export function noteRunStopped() {
  stoppedByHand = true;
}

// Track each run: what it ran (drawing, settings) and how it ended.
let wired = false;
export function wireDrawInMode() {
  if (wired) return;
  wired = true;
  useSim.subscribe((s, prev) => {
    if (s.status === 'meshing' && prev.status !== 'meshing') {
      useDrawIn.setState({ ran: { shapes: useApp.getState().shapes, key: keyNow() }, endedBy: null, showLines: false, overlapAt: [] });
      stoppedByHand = false;
      reachedAim = false;
      return;
    }
    const ended = (prev.status === 'running' || prev.status === 'meshing') && (s.status === 'settled' || s.status === 'paused');
    if (!ended) return;
    useDrawIn.setState({ endedBy: stoppedByHand || reachedAim || s.status === 'paused' ? 'hand' : 'solver' });
    stoppedByHand = false;
    reachedAim = false;
  });
}
