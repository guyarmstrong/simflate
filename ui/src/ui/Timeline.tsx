// Bottom bar in the 3D views: a player over the recorded frames. Start /
// frame back / replay / frame forward / newest, and a track that fills in as
// the run goes (like a video loading), whichever solver is running. Starting
// and stopping the solver itself is the Inflate panel's job.

import { useEffect, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useSim, type FrameInfo } from '../sim/simStore';
import { useLibrary } from '../library/library';
import { fmt } from '../model/geometry';
import { useApp } from '../state/store';
import { buildPieces, type Piece } from '../model/pieces';
import { fmtWeight, solidsWeightKg, solidsWeightNote, weightKg, weightNote } from '../model/weight';
import type { Solid } from '../model/solids';
import { jumpToSplit, useSplitAlert } from '../sim/splitWatch';
import { useSolids } from '../state/solids';
import { isSolidMesh } from '../sim/splitRisk';
import { volumeGainPct } from '../model/solids';

/** 2D: overall height. 3D: how far the panels moved (Bulge, or Dish depth for a vacuum). */
function heightName(): string {
  const st = useSolids.getState();
  return st.dim !== '3d' ? 'Height' : st.vacuum ? 'Height (in)' : 'Height (out)';
}

interface ViewProps {
  frames: number;
  current: number;
  info?: FrameInfo;
  label: string;
  statusClass: string;
  /** How much of the whole run is recorded so far, 0–1 (1 once it's done). */
  loaded: number;
  loadedNote: string;
  /** Triangles in the mesh being shown (both sheets). */
  polygons: number;
  /** The metal's weight, from the drawing (see model/weight.ts). */
  weight: { text: string; note: string } | null;
  /** First frame where Split risk goes red (amber dot on the track). */
  split: { index: number; title: string; onClick: () => void } | null;
  /** Solids (s67): the frame where the form passed its limit (red dot on the track). */
  limit?: { index: number; title: string; onClick: () => void } | null;
  /** Solids: Volume gain, % (null: not known yet), shown beside Volume. */
  gainPct?: number | null;
  isPlaying: boolean;
  onToggle: () => void;
  onScrub: (i: number) => void;
}

function TimelineView({ frames, current, info, label, statusClass, loaded, loadedNote, polygons, weight, split, limit, gainPct, isPlaying, onToggle, onScrub }: ViewProps) {
  // Split risk and the limit a couple of frames apart: one dot, both tips.
  const together = !!(split && limit && Math.abs(split.index - limit.index) <= 2);
  const dotAt = (i: number) => ({ left: `calc(7px + (100% - 14px) * ${i / Math.max(1, frames - 1)})` });
  // The On plates slot is there whenever plates are on (not only once touching), so nothing shifts.
  const platesOn = useApp((s) => s.settings.platesOn);
  const none = frames < 2;
  const go = (i: number) => onScrub(Math.max(0, Math.min(frames - 1, i)));
  return (
    <div className="timeline">
      <div className="transport">
        <button className="icon-btn" onClick={() => go(0)} disabled={none || current === 0} title="First frame" data-testid="first-frame">
          <SkipBack size={14} />
        </button>
        <button className="icon-btn" onClick={() => go(current - 1)} disabled={none || current === 0} title="Back one frame (←)" data-testid="frame-back">
          <ChevronLeft size={16} />
        </button>
        <button className="icon-btn play" onClick={onToggle} disabled={none && !isPlaying} title={isPlaying ? 'Pause the replay' : 'Replay the inflation from here (from the start if at the end)'} data-testid="play">
          {isPlaying ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button className="icon-btn" onClick={() => go(current + 1)} disabled={none || current >= frames - 1} title="Forward one frame (→)" data-testid="frame-forward">
          <ChevronRight size={16} />
        </button>
        <button className="icon-btn" onClick={() => go(frames - 1)} disabled={none || current >= frames - 1} title="Newest frame" data-testid="last-frame">
          <SkipForward size={14} />
        </button>
      </div>
      <div className="scrub-track" title={loadedNote}>
        <div className="scrub-loaded" style={{ width: `${Math.max(0, Math.min(1, loaded)) * 100}%` }}>
          <input
            type="range"
            className="scrub"
            min={0}
            max={Math.max(0, frames - 1)}
            value={current}
            disabled={none}
            style={{ ['--fill' as string]: `${frames > 1 ? (current / (frames - 1)) * 100 : 0}%` }}
            onChange={(e) => onScrub(Number(e.target.value))}
            data-testid="scrub"
          />
          {split && frames > 1 && !together && (
            <span className="split-dot on-track" role="button" style={dotAt(split.index)} title={split.title} onClick={split.onClick} data-testid="split-dot-track" />
          )}
          {limit && frames > 1 && (
            <span
              className="split-dot on-track limit-dot"
              role="button"
              style={dotAt(together && split ? Math.min(split.index, limit.index) : limit.index)}
              title={together && split ? `${limit.title}\n${split.title}` : limit.title}
              onClick={together && split ? split.onClick : limit.onClick}
              data-testid="limit-dot-track"
            />
          )}
        </div>
      </div>
      <span className={`status-pill ${statusClass}`} title={loadedNote} data-testid="run-status">
        {label}
      </span>
      <div className="stats">
        <span>
          <em>Frame</em> <b className="w-frame">{frames ? current + 1 : 0}/{frames}</b>
        </span>
        <span className="s-pressure">
          <em>Pressure</em> <b className="w-pressure">{info ? (info.pressureBar != null ? `${fmt(info.pressureBar, 2)} bar` : fmt(info.pressure, 0)) : '–'}</b>
        </span>
        <span>
          <em>{heightName()}</em> <b className="w-height">{info ? `${fmt(info.heightMm)} mm` : '–'}</b>
        </span>
        <span className="s-volume">
          <em>Volume</em> <b className="w-volume">{info ? `${fmt(info.volumeMl / 1000, 2)} L` : '–'}</b>
        </span>
        {gainPct !== undefined && (
          <span className="s-gain" title="Volume gain: how much more the solid holds than as drawn (open sides counted closed flat, where the mat seals them)">
            <em>Volume gain</em> <b className="w-gain" data-testid="volume-gain">{gainPct != null ? `${gainPct >= 0 ? '+' : '-'}${fmt(Math.abs(gainPct))}%` : '–'}</b>
          </span>
        )}
        <span className="s-weight" title={weight?.note ?? 'Weight of the metal, from the drawing'}>
          <em>Weight</em> <b className="w-weight" data-testid="weight">{weight?.text ?? '–'}</b>
        </span>
        {platesOn && (
          <span className="s-plates">
            <em>On plates</em> <b className="w-plates">{info ? `${fmt(info.contactFraction * 100, 0)}%` : '–'}</b>
          </span>
        )}
        <span className="s-stretch" title="Largest permanent stretch of the sheet">
          <em>Stretch</em> <b className="w-stretch">{info ? `${fmt(info.maxStretchPct)}%` : '–'}</b>
        </span>
        <span className="s-polygons" title="Triangles in the mesh being solved (both sheets), more is finer and slower">
          <em>Polygons</em> <b className="w-polygons">{polygons ? polygons.toLocaleString('en-GB') : '–'}</b>
        </span>
      </div>
    </div>
  );
}

/** Solids (s67): where the run passed its limit, for the red dot. */
function limitOf(infos: FrameInfo[], go: (i: number) => void): { index: number; title: string; onClick: () => void } | null {
  const last = infos[infos.length - 1];
  if (last?.limitFrame == null || infos.length < 2) return null;
  const at = last.limitFrame;
  let index = infos.findIndex((f) => f.frame >= at);
  if (index < 0) index = infos.length - 1;
  const p = fmt(infos[index].pressure, 0);
  const title = last.limitPeak != null
    ? `Limit at frame ${index + 1}: the water pressure peaked at ${fmt(last.limitPeak, 0)}, then fell while the form kept swelling, so the run stopped. Click to go there`
    : last.atLimit
    ? `Limit from frame ${index + 1}: the form would not hold more, so the pressure eased to ${fmt(last.pressure, 0)}. Click to go there`
    : `Passed its limit at frame ${index + 1} (pressure ${p}): real steel would likely split around here. Click to go there`;
  return { index, title, onClick: () => go(index) };
}

/** The status pill once a run that met its limit is done. */
function limitPill(last: FrameInfo | undefined, asked: number): { label: string; cls: string; note: string } | null {
  if (last?.limitFrame == null) return null;
  if (last.limitPeak != null) return { label: 'At limit', cls: 'settled', note: `Would not hold ${fmt(asked, 0)}: the pressure peaked at ${fmt(last.limitPeak, 0)}, where real steel would split, so the run stopped.` };
  if (last.atLimit) return { label: 'At limit', cls: 'settled', note: `Would not hold ${fmt(asked, 0)}: eased to ${fmt(last.pressure, 0)}, the most this form holds.` };
  return { label: 'Past limit', cls: 'past-limit', note: 'Ran on past its limit (red dot on the track): real steel would likely split there. Stop at limit (Inflate) holds it at its limit instead.' };
}

/** Replays recorded frames at 30 fps while `playing` is on. */
function usePlayback(playing: boolean, step: () => boolean) {
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      if (!step()) clearInterval(id);
    }, 1000 / 30);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);
}

const weightOf = (pieces: Piece[], t: number) => ({ text: fmtWeight(weightKg(pieces, t)), note: weightNote(pieces, t) });
const solidWeightOf = (solids: Solid[], t: number) => ({ text: fmtWeight(solidsWeightKg(solids, t)), note: solidsWeightNote(t) });

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** How far a Fast / Steel run has got: most of the bar is reaching the
 *  pressure (or height) asked for, the rest is coming to rest there (motion
 *  falling to the settle level, on a log scale). */
export function solverProgress(info: FrameInfo | undefined, by: 'pressure' | 'height', pressure: number, heightMm: number): number {
  if (!info) return 0;
  const reach = by === 'height' ? clamp01(info.heightMm / Math.max(heightMm, 1)) : clamp01(info.pressure / Math.max(pressure, 1));
  const rest = clamp01((Math.log10(1e-3) - Math.log10(Math.max(info.motion, 1e-12))) / (Math.log10(1e-3) - Math.log10(2e-6)));
  return 0.8 * reach + (reach > 0.98 ? 0.2 * rest : 0);
}

/** Frame step for the arrow keys (Inflate and Forms views). */
export function stepFrame(where: 'live' | 'library', d: number) {
  const s = where === 'live' ? useSim.getState() : useLibrary.getState();
  s.setPlaying(false);
  s.setCurrent(s.current + d);
}

export function LiveTimeline() {
  const frames = useSim((s) => s.frames.length);
  const current = useSim((s) => s.current);
  const info = useSim((s) => s.infos[s.current]);
  const newest = useSim((s) => s.infos[s.infos.length - 1]);
  const status = useSim((s) => s.status);
  const playing = useSim((s) => s.playing);
  const reference = useSim((s) => s.reference);
  const refProgress = useSim((s) => s.refProgress);
  const meshVersion = useSim((s) => s.meshVersion);
  const polygons = useSim((s) => (s.mesh ? s.mesh.indices.length / 3 : 0));
  const settings = useApp((s) => s.settings);
  const shapes = useApp((s) => s.shapes);
  const hiddenRoles = useApp((s) => s.hiddenRoles);
  const pieces = useMemo(() => buildPieces(shapes, hiddenRoles).pieces, [shapes, hiddenRoles]);
  const is3dDrawing = useSolids((q) => q.dim) === '3d';
  const solidList = useSolids((q) => q.solids);
  const weight = useMemo(
    () => (is3dDrawing ? (solidList.length ? solidWeightOf(solidList, settings.thicknessMm) : null) : pieces.length ? weightOf(pieces, settings.thicknessMm) : null),
    [is3dDrawing, solidList, pieces, settings.thicknessMm],
  );
  const splitLive = useSplitAlert('live');
  const infos = useSim((s) => s.infos);
  const { setCurrent, setPlaying } = useSim.getState();
  const limit = limitOf(infos, (i) => {
    setPlaying(false);
    setCurrent(i);
  });
  // Solids (2.0): Volume gain over the solids as drawn.
  const is3d = useSolids((q) => q.dim) === '3d';
  const runVolume = useSolids((q) => q.runVolumeMm3);
  const solidMesh = useSim((s) => !!s.mesh && isSolidMesh(s.mesh));
  const gainPct = is3d ? (solidMesh && info ? volumeGainPct(runVolume, info.volumeMl) : null) : undefined;

  usePlayback(playing, () => {
    const s = useSim.getState();
    if (s.current >= s.frames.length - 1) {
      // At the newest frame: keep following a live run, else stop. A
      // Reference run adds a frame a minute, so the replay stops there.
      if (s.status !== 'running' || s.reference) setPlaying(false);
      return s.status === 'running' && !s.reference;
    }
    s.setCurrent(s.current + 1);
    return true;
  });

  const running = status === 'running' || status === 'meshing';
  // The bar only grows during a run (motion can flicker back up).
  const peak = useRef({ version: -1, value: 0 });
  if (peak.current.version !== meshVersion) peak.current = { version: meshVersion, value: 0 };
  let loaded = 0;
  if (status === 'settled' || status === 'paused' || (status === 'error' && frames > 1)) loaded = 1;
  else if (running && frames) {
    const p = reference ? (refProgress?.fraction ?? 0) : solverProgress(newest, settings.inflateBy, settings.pressure, settings.heightMm);
    loaded = peak.current.value = Math.max(peak.current.value, Math.min(0.99, p));
  }
  const pct = `${Math.round(loaded * 100)}%`;
  const pill = status === 'settled' ? limitPill(newest, settings.pressure) : null;
  const label =
    status === 'running'
      ? `${reference ? 'Reference' : 'Inflating'} ${pct}`
      : pill?.label ?? { idle: 'Ready', meshing: 'Meshing…', running: '', paused: 'Paused', settled: 'Settled', error: 'Error' }[status];
  const minutes = refProgress?.secondsLeft != null && refProgress.fraction > 0.02 ? ` · at most ${Math.max(1, Math.round(refProgress.secondsLeft / 60))} min left` : '';
  const loadedNote = running
    ? reference
      ? `Reference · ${refProgress?.phase ?? 'starting'} · ${pct}${minutes}`
      : `${pct} of the way: reaching the ${settings.inflateBy === 'height' ? 'target height' : 'pressure'}, then coming to rest. The bright part of the track is recorded and can be scrubbed.`
    : status === 'settled'
      ? pill?.note ?? 'The whole run is recorded: scrub or step through it.'
      : '';

  return (
    <TimelineView
      frames={frames}
      current={current}
      info={info}
      label={label}
      statusClass={pill?.cls ?? status}
      loaded={frames ? loaded : 0}
      loadedNote={loadedNote}
      polygons={polygons}
      weight={weight}
      split={splitLive ? { ...splitLive, onClick: () => jumpToSplit('live') } : null}
      limit={limit}
      gainPct={gainPct}
      isPlaying={playing}
      onToggle={() => {
        if (playing) return setPlaying(false);
        if (current >= frames - 1) setCurrent(0);
        setPlaying(true);
      }}
      onScrub={(i) => {
        setPlaying(false);
        setCurrent(i);
      }}
    />
  );
}

export function LibraryTimeline() {
  const view = useLibrary((s) => s.view);
  const current = useLibrary((s) => s.current);
  const playing = useLibrary((s) => s.playing);
  const { setCurrent, setPlaying } = useLibrary.getState();
  const frames = view?.frames.length ?? 0;
  const splitLib = useSplitAlert('library');

  usePlayback(playing, () => {
    const s = useLibrary.getState();
    const n = s.view?.frames.length ?? 0;
    if (s.current >= n - 1) {
      setPlaying(false);
      return false;
    }
    s.setCurrent(s.current + 1);
    return true;
  });

  const libLimit = limitOf(view?.infos ?? [], (i) => {
    setPlaying(false);
    setCurrent(i);
  });
  const libNewest = view?.infos[view.infos.length - 1];
  const libPill = view?.kind !== 'snapshot' && view?.done ? limitPill(libNewest, (view.settings as { pressure?: number } | undefined)?.pressure ?? 0) : null;
  const label = !view ? 'Nothing open' : view.kind === 'snapshot' ? 'Form' : view.done ? libPill?.label ?? 'Saved run' : 'Running…';
  return (
    <TimelineView
      frames={frames}
      current={current}
      info={view?.infos[current]}
      label={label}
      statusClass={view?.done === false ? 'running' : 'settled'}
      loaded={view ? 1 : 0}
      loadedNote=""
      polygons={view?.mesh ? view.mesh.indices.length / 3 : 0}
      weight={view?.settings ? (view.solids?.length ? solidWeightOf(view.solids, view.settings.thicknessMm) : view.pieces?.length ? weightOf(view.pieces, view.settings.thicknessMm) : null) : null}
      split={splitLib ? { ...splitLib, onClick: () => jumpToSplit('library') } : null}
      limit={libLimit}
      isPlaying={playing}
      onToggle={() => {
        if (playing) return setPlaying(false);
        if (current >= frames - 1) setCurrent(0);
        setPlaying(true);
      }}
      onScrub={(i) => {
        setPlaying(false);
        setCurrent(i);
      }}
    />
  );
}
