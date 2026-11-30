// The undo list (session 37, Guy; as KeyShot's Edit → Undo flyout): a
// compact list of the steps you can undo, newest at the top, in two short
// columns side by side, yours and the AI's (the AI's many quick calls folded
// into one row per job), so your own steps never get lost among thousands
// of the AI's. Click a step to go back to before it; hovering strikes
// through what else goes with it (later steps, in both columns). Redo
// brings it all back. Shown off Edit → Undo, and under the undo arrow
// (right-click or hold).

import { useState } from 'react';
import { create } from 'zustand';
import { useApp } from '../state/store';
import { useSceneHistory, sceneHistory } from '../state/sceneHistory';
import { drawingEntries, sceneEntries, type Entry } from '../state/historyLog';

/** The undo arrow's own list (right-click / hold), as opposed to the Edit menu's flyout. */
export const useHistoryPanel = create<{ open: boolean }>(() => ({ open: false }));

interface Row {
  by: 'ai' | 'person';
  label: string;
  /** Earliest step in the row: going back undoes to before it. */
  first: number;
  calls: number;
  at: number;
  job?: string;
}

/** AI steps fold together while they share a job, or (no job) come within 15 s of each other with nothing of yours between. */
function rows(entries: Entry[]): Row[] {
  const out: Row[] = [];
  for (const e of entries) {
    const prev = out[out.length - 1];
    if (e.meta.by === 'ai' && prev?.by === 'ai') {
      const same = e.meta.job ? prev.job === e.meta.job : !prev.job && e.meta.at - prev.at < 15000;
      if (same) {
        prev.calls++;
        prev.at = e.meta.at;
        if (!e.meta.job && prev.label !== e.label && !prev.label.endsWith(' and more')) prev.label = `${prev.label} and more`;
        continue;
      }
    }
    out.push({ by: e.meta.by, label: e.meta.by === 'ai' && e.meta.job ? e.meta.job : e.label, first: e.index, calls: 1, at: e.meta.at, job: e.meta.job });
  }
  return out;
}

/** The two short columns; `done` closes whatever holds them. */
export function UndoList({ done }: { done: () => void }) {
  const scenes = useApp((s) => s.mode === 'render');
  // Redraw on any change of either history.
  useApp((s) => s.past);
  useSceneHistory((s) => s.past);
  const [hover, setHover] = useState<Row | null>(null);
  const entries = scenes ? sceneEntries() : drawingEntries();
  const list = rows(entries).reverse();
  const newest = list[0];
  const goBack = (r: Row) => {
    const n = entries.length - r.first;
    const undo = scenes ? sceneHistory.undo : useApp.getState().undo;
    for (let i = 0; i < n; i++) undo();
    done();
  };
  const column = (who: 'person' | 'ai') => {
    const rs = list.filter((r) => r.by === who);
    return (
      <div className="undo-col">
        <p className="undo-head">{who === 'ai' ? 'AI' : 'You'}</p>
        {rs.map((r) => (
          <button
            key={r.first}
            className={`undo-row${who === 'ai' ? ' ai' : ''}${hover && r.first >= hover.first ? ' goes' : ''}`}
            onClick={() => goBack(r)}
            onPointerEnter={() => setHover(r)}
            onPointerLeave={() => setHover(null)}
            title={`${r.label}${r.calls > 1 ? ` (${r.calls} steps)` : ''}: click to go back to before this`}
          >
            <span>{r.label}</span>
            <em>{r === newest ? 'Ctrl+Z' : r.calls > 1 ? `×${r.calls}` : ''}</em>
          </button>
        ))}
        {!rs.length && <p className="undo-none">None</p>}
      </div>
    );
  };
  return (
    <div className="undo-list" data-testid="undo-list">
      {column('person')}
      {column('ai')}
    </div>
  );
}

/** Under the undo arrow (right-click or hold). */
export function HistoryPanel() {
  const open = useHistoryPanel((s) => s.open);
  if (!open) return null;
  const close = () => useHistoryPanel.setState({ open: false });
  return (
    <div className="undo-pop-back" onPointerDown={close}>
      <div className="undo-pop" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && close()} tabIndex={-1}>
        <UndoList done={close} />
      </div>
    </div>
  );
}
