import { create } from 'zustand';
import { isAiWindow } from '../windowScope';

// Actions that live inside App (they need its state) and that the AI
// connection's tools call: App sets them when it mounts.

export const appHooks: {
  /** Save the piece as on screen to Forms (the Save form button). */
  snapshot: (() => Promise<void>) | null;
  /** Until this time (ms) the Inflate panel doesn't re-run by itself on a
   *  changed setting or piece: the AI connection changes several things and
   *  then runs once (session 31 test report). */
  holdRerunUntil: number;
  /** The Draw panel's Inflate button was pressed (s67): the Inflate panel
   *  starts a run on opening if there is none yet or the drawing changed. */
  startOnInflate?: boolean;
  /** A draw-in correction loop is running (session 55): it alone starts runs and edits the drawing. */
  drawInBusy?: boolean;
  /** In draw-in correction mode: the drawing, settings and undo are locked. */
  drawInOn?: boolean;
  /** The correction itself is writing the drawing (let it through the lock). */
  drawInWriting?: boolean;
  /** The run on now was started by the AI (it may go on in the background, and Pause pauses it). */
  aiRun: boolean;
  /** Pause paused that run: carry it on when the AI is let go again. */
  pausedRun: boolean;
} = { snapshot: null, holdRerunUntil: 0, aiRun: false, pausedRun: false };

/** Is the Inflate panel's automatic re-run held? */
export const rerunHeld = () => Date.now() < appHooks.holdRerunUntil || !!appHooks.drawInBusy || !!appHooks.drawInOn;

/** Who is driving (session 31, Guy): an AI working in the window shows a bar
 *  with Take over; taking over pauses the AI (it may still look, not change)
 *  until the person presses Hand back or tells the AI in chat to carry on
 *  (it then calls resume_control). */
export interface AiControl {
  /** The person has taken over. */
  paused: boolean;
  /** Last tool an AI used, and when (ms). */
  last: string | null;
  lastAt: number;
  /** A tool call is running now (e.g. waiting for a run to settle). */
  busy: number;
}
export const useAiControl = create<AiControl>(() => ({ paused: false, last: null, lastAt: 0, busy: 0 }));

// ── Working beside the person (session 37, Guy) ──────────────────────────
// In the person's own window the AI may edit the file while they work, but
// never changes what they're looking at (tab, open scene, camera, lighting
// on screen) while they're using it: it's told to use its own window
// (window_open) instead. In an AI window it drives everything.

/** Last time the person used this window (a real mouse, wheel or key; the AI's own ui_click doesn't count). */
let lastHuman = 0;
const PERSON_ACTIVE_MS = 20_000;
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const) {
  window.addEventListener(
    ev,
    (e) => {
      if (e.isTrusted && (ev !== 'pointermove' || (e as PointerEvent).buttons)) lastHuman = Date.now();
    },
    { capture: true, passive: true },
  );
}

// Development only: act as if the person just used the window (testing the "beside you" rules).
if (import.meta.env.DEV) Object.assign(window, { __markHuman: () => (lastHuman = Date.now()), __forgetHuman: () => (lastHuman = 0) });

/** When the person last used this window (ms; 0 = not yet). */
export const lastHumanAt = () => lastHuman;

/** The person is using this window right now (never in an AI's own window). */
export function personActive(): boolean {
  return !isAiWindow && Date.now() - lastHuman < PERSON_ACTIVE_MS;
}

/** Throws (a plain answer for the AI) if `what` would change the person's view while they're using it. */
export function mayChangeView(what: string) {
  if (!personActive()) return;
  throw new Error(
    `${what} would change what the person is looking at, and they're using their Simflate window right now (in the last ${PERSON_ACTIVE_MS / 1000} s), so it wasn't done. ` +
      'You can still edit their file without changing their view (e.g. scene_add_items on the open scene, set_lighting). For anything that needs its own tab, view or camera, work in your own window: window_open, then bring their work over (export_sim_file here with window: "main", import_sim_file there), or ask them in chat, or try again when they pause.',
  );
}

// ── What the AI is doing, in any window (session 37): the shell tells every
// window when a call starts and ends, and the job the AI named (ai_status),
// so the AI switch can open and say "AI window 1 · inflating" in Guy's window.

export interface AiJob {
  text: string;
  done?: number | null;
  total?: number | null;
  window?: string;
}
export interface AiActivity {
  /** Calls running now, per window. */
  running: Record<string, { tool: string; n: number }>;
  /** The last call to end: where, which tool, when (ms). */
  last: { window: string; tool: string; at: number } | null;
  job: AiJob | null;
}
export const useAiActivity = create<AiActivity>(() => ({ running: {}, last: null, job: null }));

export function aiActivityEvent(p: { phase: 'start' | 'end' | 'job'; window?: string; tool?: string; job?: AiJob | null }) {
  useAiActivity.setState((s) => {
    if (p.phase === 'job') return { job: p.job ?? null };
    const w = p.window ?? 'main';
    const cur = s.running[w];
    if (p.phase === 'start') return { running: { ...s.running, [w]: { tool: p.tool ?? '', n: (cur?.n ?? 0) + 1 } } };
    const n = Math.max(0, (cur?.n ?? 1) - 1);
    const running = { ...s.running };
    if (n) running[w] = { tool: cur!.tool, n };
    else delete running[w];
    return { running, last: { window: w, tool: p.tool ?? cur?.tool ?? '', at: Date.now() } };
  });
}

// A call to an AI window that was closed mid-call never sends its end, so its
// "running" stayed in Guy's window forever (session 50: "AI window 2 ·
// inflate" after the window was gone). Every 5 s, drop windows that no longer exist.
if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
  setInterval(() => {
    const busy = Object.keys(useAiActivity.getState().running).filter((w) => w !== 'main');
    if (!busy.length) return;
    void import('@tauri-apps/api/window')
      .then(async ({ getAllWindows }) => {
        const open = new Set((await getAllWindows()).map((w) => w.label));
        const gone = busy.filter((w) => !open.has(w));
        if (!gone.length) return;
        useAiActivity.setState((s) => {
          const running = { ...s.running };
          for (const w of gone) delete running[w];
          return { running };
        });
      })
      .catch(() => {});
  }, 5000);
}

// ── Developer access (session 37, Guy): dev_eval runs code inside Simflate,
// so it works only after the person clicks Allow in Simflate's own pop-up
// (a real click; the AI can't approve itself). Lasts until Simflate closes
// or they switch it off (the red DEV mark on the AI switch). Development
// builds don't ask.

export interface DevAsk {
  reason: string;
  client: string;
  resolve: (ok: boolean) => void;
}
export const useDevAccess = create<{ allowed: boolean; ask: DevAsk | null }>(() => ({ allowed: false, ask: null }));
/** The AI app that said hello to this window (MCP initialize), for the pop-up. */
export const aiClient = { name: '' };

// ── Which AI apps have connected, and when (session 54, Guy) ──────────
// Each app says hello (MCP initialize, with its name) when it starts its
// connection; Settings shows "last connected 5 min ago" on that app's row,
// so you can see ChatGPT or Claude really got through. Kept between runs.

const SEEN_KEY = 'simflate.aiSeen';
function loadSeen(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
export const useAiSeen = create<Record<string, number>>(() => loadSeen());
/** Kept under the row's key ("code", "desktop", "chatgpt"), or for any
 *  other app under "other:" + its own name. */
export function noteAiHello(name: string, title: string) {
  const app = aiAppOf(`${name} ${title}`);
  const key = app === 'other' ? `other:${(title || name).trim().slice(0, 60) || 'an unnamed app'}` : app;
  useAiSeen.setState({ [key]: Date.now() });
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(useAiSeen.getState()));
  } catch {
    /* storage full or off: shown this run only */
  }
}
/** Which Settings row a client name belongs to. */
export function aiAppOf(name: string): 'code' | 'desktop' | 'chatgpt' | 'other' {
  const n = name.toLowerCase();
  if (/claude[\s_-]*code/.test(n)) return 'code';
  if (n.includes('claude')) return 'desktop';
  if (/codex|chatgpt|openai/.test(n)) return 'chatgpt';
  return 'other';
}
