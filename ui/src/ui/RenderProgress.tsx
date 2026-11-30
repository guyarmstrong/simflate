// The Render progress (session 39, Guy): one bar for the whole job, from the
// click to the finished picture (lighting, reflections between pieces, each
// tile, saving), with the step in words, time spent and about how long is left.
// Used by Render and Render several (there the bar covers every picture).

import { useEffect, useRef, useState } from 'react';

export interface RenderState {
  /** 0 … 1 of the whole job. */
  fraction: number;
  step: string;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function RenderProgressBar({ state, onCancel }: { state: RenderState; onCancel: () => void }) {
  const start = useRef(Date.now());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const spent = (now - start.current) / 1000;
  const f = Math.min(1, Math.max(0, state.fraction));
  // Time left once there's enough to go on (the first steps are the least even).
  const left = f > 0.08 && spent > 2 ? (spent / f) * (1 - f) : null;
  return (
    <div className="render-progress" data-testid="render-progress">
      <div className="render-bar">
        <div style={{ width: `${Math.round(f * 100)}%` }} />
      </div>
      <div className="render-progress-row">
        <span className="render-step" title={state.step}>
          {Math.round(f * 100)} % · {state.step}
        </span>
        <span className="render-time">{left !== null ? `${clock(left)} left` : clock(spent)}</span>
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
