// Correct draw-in switch (session 55, Guy): a pill with its words inside, at
// the left end of the row under the mode switch in Draw and in Inflate.
// Three states (sim/drawInRun.ts): greyed until a run of this drawing has
// stopped or settled; off, ready; on, correcting at the frame on screen when
// it was turned on, with everything else locked until it's turned off.

import { useEffect } from 'react';
import { RotateCw } from 'lucide-react';
import { useApp } from '../state/store';
import { useSim } from '../sim/simStore';
import { drawInBlocked, endDrawIn, startDrawIn, useDrawIn, wireDrawInMode } from '../sim/drawInRun';
import { DRAW_IN_ADJUSTED, DRAW_IN_ORIGINAL } from '../model/drawIn';

const ABOUT =
  'Correct draw-in: inflating pulls the edge in, so the form shrinks away from your drawing (an L folds towards a V, bold strokes go thin). Inflate, stop at the frame you want (or let it settle), then turn this on: a corrected outline is made beside your drawing, opened out by the measured pull-in, and re-inflated to the same height until its edge lands on your drawing. While it is on, the drawing and settings are locked: turn it off to change them.';

/** Why it's greyed now (null: it can be turned on). Re-checked as the run, drawing or settings change. */
function useBlocked(): string | null {
  useSim((s) => `${s.source}|${s.status}|${s.frames.length > 1}|${s.reference}|${!!s.mesh}`);
  useDrawIn((s) => s.ran);
  useApp((s) => s.shapes);
  useApp((s) => s.settings);
  return drawInBlocked();
}

export function DrawInSwitch() {
  useEffect(wireDrawInMode, []);
  const on = useDrawIn((s) => s.on);
  const busy = useDrawIn((s) => s.busy);
  const blocked = useBlocked();
  const greyed = !on && !!blocked;
  const set = () => {
    if (on) return endDrawIn();
    // Greyed but still clickable, so a click says why (a toast, fades on its own).
    if (greyed) return useApp.getState().showToast('Inflate and settle or stop first', undefined, 2500);
    void startDrawIn().catch((e) => useApp.getState().showToast(e instanceof Error ? e.message : String(e)));
  };
  return (
    <span className={`drawin-switch${on ? ' on' : ''}${busy ? ' busy' : ''}`} title={greyed ? blocked! : ABOUT}>
      <button type="button" role="switch" aria-checked={on} aria-disabled={greyed} className={`drawin-pill${on ? ' on' : ''}${greyed ? ' greyed' : ''}`} onClick={set} data-testid="draw-in">
        <span className="drawin-knob">
          <RotateCw size={13} />
          Correct draw-in
        </span>
      </button>
    </span>
  );
}

/** Key in the 3D view while the switch is on: the drawing in yellow, the
 *  adjusted outline in blue once made, and a short readout of the correction
 *  (Guy, s55: kept here, not in the top bar). */
export function DrawInKey() {
  const on = useDrawIn((s) => s.on || s.showLines);
  const read = useDrawIn((s) => s.read);
  const adjusted = useApp((s) => s.shapes.some((x) => x.drawIn && !x.drawIn.ghost));
  if (!on) return null;
  const mm = (v: number) => `${v.toFixed(1)} mm`;
  return (
    <div className="drawin-key" data-testid="draw-in-key">
      <span>
        <i style={{ background: `repeating-linear-gradient(90deg, ${DRAW_IN_ORIGINAL} 0 6px, transparent 6px 10px)` }} />
        Original outline
      </span>
      {adjusted && (
        <span>
          <i style={{ background: DRAW_IN_ADJUSTED }} />
          Adjusted outline
        </span>
      )}
      {read && (
        <dl className="drawin-read" data-testid="draw-in-read">
          {/* Only the outcome (Guy): while it runs the switch says it's on. */}
          {read.status !== 'Correcting' && read.status !== 'Measuring' && (
            <>
              <dt className="drawin-status">{read.status}</dt>
              <dd className="drawin-status" />
            </>
          )}
          <dt>Height</dt>
          <dd>{read.heightMm == null ? 'settled' : mm(read.heightMm)}</dd>
          {read.pass != null && (
            <>
              <dt>Pass</dt>
              <dd>
                {read.pass} <span className="drawin-max">max {read.of}</span>
              </dd>
            </>
          )}
          {read.meanMm != null && (
            <>
              <dt>Off, average</dt>
              <dd>{mm(read.meanMm)}</dd>
              <dt>Off, worst</dt>
              <dd>{mm(read.worstMm!)}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}
