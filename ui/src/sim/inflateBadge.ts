// The Inflate tab's dial (Guy, session 33): spins while a run goes (Claude's
// runs too), turns green when a run finishes while you're on Draft or Forms,
// and goes back to resting once you've been to Inflate to see it.

import { create } from 'zustand';
import { useSim } from './simStore';
import { useApp } from '../state/store';

export const useInflateDone = create<{ done: boolean }>(() => ({ done: false }));

let wired = false;
export function wireInflateBadge() {
  if (wired) return;
  wired = true;
  useSim.subscribe((s, prev) => {
    const wasRunning = prev.status === 'running' || prev.status === 'meshing';
    if (wasRunning && s.status === 'settled' && useApp.getState().mode !== 'inflate') useInflateDone.setState({ done: true });
    // A new run starts afresh.
    if (s.status === 'meshing' && prev.status !== 'meshing') useInflateDone.setState({ done: false });
  });
  useApp.subscribe((s, prev) => {
    if (s.mode === 'inflate' && prev.mode !== 'inflate') useInflateDone.setState({ done: false });
  });
}
