// Who is driving (sessions 31-32, Guy): the AI switch is always in the top
// bar (desktop app). Off, it is grey and a click opens "Connect an AI": turn
// the connection on, and what to copy into Claude Code or Claude for desktop.
// On, it is a throw switch: "AI" in a round knob on the left (its ring turns
// while an AI is working); a click slides it to the pause sign. Pause stops
// the AI changing anything (it may still look; a wait in progress ends)
// until you switch it back, or tell the AI in chat to carry on (it then calls
// resume_control). Long press or right-click reopens the window.

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Pause, Settings, X } from 'lucide-react';
import { create } from 'zustand';
import { useAiActivity, useAiControl, useAiSeen, useDevAccess } from '../mcp/hooks';
import { isAiWindow, windowLabel } from '../windowScope';
import { setAiPaused, setMcp, useMcp } from '../mcp/bridge';
import { isDesktop } from '../io/files';
import { useSim } from '../sim/simStore';
import { useApp } from '../state/store';
import { solverProgress } from './Timeline';
import { useModels } from '../state/models';
import { Toggle } from './controls';
import { useDragOffset } from './dragDialog';

/** Counts as working this long after the AI's last call (ms). */
const LINGER = 4000;

const NAMES: Record<string, string> = {
  inflate: 'inflating',
  wait_until_settled: 'waiting for the run',
  sweep: 'trying several settings',
  screenshot: 'looking at the screen',
  get_state: 'reading the drawing',
  get_results: 'reading results',
  import_file: 'importing',
  save_project: 'saving',
  save_form: 'saving a form',
};

export function AiStatus() {
  const on = useMcp((s) => s.on);
  const { paused } = useAiControl();
  const act = useAiActivity();
  const devOn = useDevAccess((d) => d.allowed);
  const sim = useSim();
  const settings = useApp((st) => st.settings);
  const setOpen = (o: boolean) => useSettings.setState({ open: o });
  const open = useSettings((st) => st.open);
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!isDesktop) return null;
  // In an AI's own window only its own work counts; Guy's window shows the AI's work anywhere.
  const mine = (w: string) => !isAiWindow || w === windowLabel;
  const runningHere = Object.entries(act.running).filter(([w]) => mine(w));
  const lastHere = act.last && mine(act.last.window) ? act.last : null;
  const where = runningHere[0]?.[0] ?? lastHere?.window ?? windowLabel;
  const tool = runningHere[0]?.[1].tool ?? lastHere?.tool ?? '';
  const working = on && (runningHere.length > 0 || (!!lastHere && Date.now() - lastHere.at < LINGER));
  // The named job shows only while the AI works in the window it was named for.
  const job = act.job && (act.job.window ?? 'main') === where ? act.job : null;
  const doing = job?.text ? job.text : tool ? (NAMES[tool] ?? cap(tool.replace(/_/g, ' '))) : 'Working';
  // A run going on in this window: its own progress (as the timeline's "Inflating 64%").
  const runHere = where === windowLabel && (sim.status === 'running' || sim.status === 'meshing') && ['inflate', 'wait_until_settled', 'sweep', 'set_settings'].includes(tool);
  const runP = runHere ? (sim.reference ? (sim.refProgress?.fraction ?? 0) : solverProgress(sim.infos[sim.infos.length - 1], settings.inflateBy, settings.pressure, settings.heightMm)) : null;
  const count = !paused && job?.total ? `${job.done ?? 0}/${job.total}` : !paused && !job && runP !== null ? `${Math.round(Math.min(0.99, runP) * 100)}%` : '';
  const place = !isAiWindow && where !== windowLabel ? `${where.replace('ai-', 'AI ')} · ` : '';
  // Developer access on: the switch stays open, its circle red, "DEV" where the action goes.
  const wide = on && (working || (paused && !!job) || devOn);
  const text = paused ? `Paused${job?.text ? ` · ${job.text}` : ''}` : `${place}${doing}`;
  const progress = paused ? null : job?.total ? Math.max(0, Math.min(1, (job.done ?? 0) / job.total)) : runP !== null ? Math.min(0.99, runP) : null;
  const title = !on
    ? 'AI control is off: click to allow it, or to connect an AI app (Claude Code, Claude for desktop)'
    : paused
      ? 'Paused: the AI can look but changes nothing (in any window) until you switch this back, or tell it in chat to carry on. Long press or right-click: AI settings'
      : devOn
        ? 'Developer access is on: the AI can run code inside Simflate until it closes. End it in AI settings (long press or right-click). Click to pause the AI.'
        : wide
        ? `${place ? `In ${where.replace('ai-', 'AI window ')}: ` : ''}${paused ? text : doing}${count ? ` (${count})` : ''}. Click to pause the AI; long press or right-click: AI settings`
        : 'AI control is on: AI apps can work in Simflate. Click to pause them; long press or right-click: AI settings';
  return (
    <span className="ai-slot">
      <button
        type="button"
        role="switch"
        aria-checked={on && paused}
        aria-label={!on ? 'Connect an AI' : paused ? 'AI paused: switch to let the AI carry on' : 'Pause the AI'}
        className={`ai-switch${!on ? ' off' : ''}${working && !paused ? ' working' : ''}${on && paused ? ' paused' : ''}${wide ? ' wide' : ''}${on && devOn ? ' dev' : ''}`}
        title={title}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          held.current = false;
          clearTimeout(timer.current);
          timer.current = window.setTimeout(() => {
            held.current = true;
            setOpen(true);
          }, 500);
        }}
        onPointerUp={() => clearTimeout(timer.current)}
        onPointerLeave={() => clearTimeout(timer.current)}
        onContextMenu={(e) => {
          e.preventDefault();
          setOpen(!open);
        }}
        onClick={() => {
          if (held.current) {
            held.current = false;
            return;
          }
          if (!on) setOpen(!open);
          else void setAiPaused(!paused);
        }}
        data-testid="ai-pause"
      >
        <span className="ai-end left">{on && paused ? 'AI' : null}</span>
        <span className="ai-end right">{on && !paused ? <Pause size={11} strokeWidth={2.6} /> : null}</span>
        {wide && (
          <span className="ai-text" data-testid="ai-text">
            <span className="ai-main">
              {devOn && <span className="ai-devtag">DEV</span>}
              {devOn && !working && !paused ? null : devOn ? ` · ${text}` : text}
            </span>
            {count && <span className="ai-count">{count}</span>}
          </span>
        )}
        {progress !== null && <span className="ai-prog" style={{ width: `${progress * 100}%` }} />}
        <span className="ai-knob">
          <span className="ai-ring" />
          {on && paused ? <Pause size={11} strokeWidth={2.6} /> : 'AI'}
        </span>
      </button>
    </span>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Where this copy of Simflate is, for Claude for desktop's settings (it
 *  starts `Simflate --mcp-stdio`, which passes messages to this window). */
async function programPath(): Promise<string> {
  try {
    const { resourceDir } = await import('@tauri-apps/api/path');
    const dir = await resourceDir();
    const mac = navigator.userAgent.includes('Mac');
    return mac ? dir.replace(/Resources\/?$/, 'MacOS/blownsim') : `${dir.replace(/[\\/]$/, '')}\\blownsim.exe`;
  } catch {
    return navigator.userAgent.includes('Mac') ? '/Applications/Simflate.app/Contents/MacOS/blownsim' : 'C:\\Program Files\\Simflate\\blownsim.exe';
  }
}

/** The Settings window (cog by File / Edit, session 32). One section so far:
 *  the AI connection. The AI switch opens it too. */
export const useSettings = create<{ open: boolean }>(() => ({ open: false }));

export function SettingsButton() {
  return (
    <button className="icon-btn settings-cog" onClick={() => useSettings.setState({ open: true })} title="Settings: AI connection" data-testid="settings">
      <Settings size={16} />
    </button>
  );
}

export function SettingsDialog() {
  const drag = useDragOffset();
  const open = useSettings((st) => st.open);
  if (!open) return null;
  const close = () => useSettings.setState({ open: false });
  return (
    <div className="dialog-backdrop dim" onPointerDown={close}>
      <div className="dialog settings-dialog" style={drag.style} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && close()} tabIndex={-1} data-testid="settings-dialog">
        <div className="look-flyout-head">
          <h3 {...drag.handle}>Settings</h3>
          <button className="icon-btn" onClick={close} title="Close">
            <X size={14} />
          </button>
        </div>
        <h4>Inflate</h4>
        <StopAtLimit />
        <h4>Import</h4>
        <LinkOnImport />
        <h4>AI connection</h4>
        {isDesktop ? <ConnectAi /> : <p className="muted small">The AI connection is in the desktop app only.</p>}
      </div>
    </div>
  );
}

/** Stop at limit (s67, Guy): show or hide its switch in Inflate, and what
 *  it is set to (used whether the switch shows or not). */
function StopAtLimit() {
  const on = useApp((s) => s.settings.stopAtLimit !== false);
  const shown = useApp((s) => s.settings.showStopAtLimit !== false);
  const update = useApp((s) => s.updateSettings);
  return (
    <>
      <label className="settings-check" title="Inflating by pressure (2D and 3D). Fast and Static: if a form passes its limit (it keeps swelling at full pressure, where real steel would split), the pressure eases down until it holds. Reference: the run stops where the water pressure peaks and falls. Off: it runs on, and the timeline marks where it passed the limit." data-testid="settings-stop-at-limit">
        <input type="checkbox" checked={on} onChange={(e) => update({ stopAtLimit: e.target.checked })} />
        Stop at limit
      </label>
      <label className="settings-check" title="Show the Stop at limit switch at the bottom of Inflate by. Hidden, runs still use the setting above." data-testid="settings-show-stop-at-limit">
        <input type="checkbox" checked={shown} onChange={(e) => update({ showStopAtLimit: e.target.checked })} />
        Show the Stop at limit switch in Inflate
      </label>
    </>
  );
}

/** This project's import setting (s64, Guy): link a model's parts that come
 *  in wearing the same material. Saved with the project; on by default. */
function LinkOnImport() {
  const on = useModels((s) => s.linkOnImport);
  const set = (v: boolean) => {
    useModels.setState({ linkOnImport: v });
    if (!useApp.getState().project.dirty) useApp.getState().setProject({ dirty: true });
  };
  return (
    <label className="settings-check" title="When a model comes into a scene, its parts wearing the same material share it: change one, they all change (as in KeyShot). Unlink material frees one. Saved with this project." data-testid="settings-link-on-import">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      Link parts with the same material when a model comes in (this project)
    </label>
  );
}

type AppKey = 'code' | 'desktop' | 'chatgpt';
const APP_NAME: Record<AppKey, string> = { code: 'Claude Code', desktop: 'Claude', chatgpt: 'ChatGPT' };

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

type AppRow = { state: 'connected' | 'other' | 'no' | 'missing' | 'checking' | 'working' | 'failed'; note: string };

function ConnectAi() {
  const mcp = useMcp();
  const [exe, setExe] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const seen = useAiSeen();
  const checking: AppRow = { state: 'checking', note: 'Checking…' };
  const [apps, setApps] = useState<Record<AppKey, AppRow>>({ code: checking, desktop: checking, chatgpt: checking });
  const [showCopy, setShowCopy] = useState<Record<string, boolean>>({});
  const check = () =>
    void invoke<{ code: AppRow; desktop: AppRow; chatgpt?: AppRow; exe: string }>('ai_apps_status', { url: mcp.url }).then(
      (r) => {
        setApps({ code: r.code, desktop: r.desktop, chatgpt: r.chatgpt ?? { state: 'no', note: 'Not set up' } });
        if (r.exe) setExe(r.exe);
      },
      () => setApps({ code: { state: 'no', note: '' }, desktop: { state: 'no', note: '' }, chatgpt: { state: 'no', note: '' } }),
    );
  useEffect(() => {
    void programPath().then((p) => setExe((e) => e || p));
    check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mcp.url]);
  const claudeCode = `claude mcp add --transport http -s user simflate ${mcp.url}`;
  const desktop = JSON.stringify({ mcpServers: { simflate: { command: exe, args: ['--mcp-stdio'] } } }, null, 2);
  const chatgpt = `[mcp_servers.simflate]
command = ${exe.includes("'") ? JSON.stringify(exe) : `'${exe}'`}
args = ["--mcp-stdio"]
startup_timeout_sec = 60
tool_timeout_sec = 900`;
  const copy = (what: string, text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(what);
        setTimeout(() => setCopied(null), 1500);
      },
      () => setCopied(null),
    );
  const connect = (app: AppKey) => {
    setApps((a) => ({ ...a, [app]: { state: 'working', note: 'Connecting…' } }));
    void invoke<AppRow>('ai_app_connect', { app, url: mcp.url }).then(
      (r) => setApps((a) => ({ ...a, [app]: r })),
      (e) => {
        setApps((a) => ({ ...a, [app]: { state: 'failed', note: String(e) } }));
        setShowCopy((c) => ({ ...c, [app]: true }));
      },
    );
  };
  const copyBtn = (what: string, text: string, label = 'Copy') => (
    <button className="icon-btn" onClick={() => copy(what, text)} title={text} data-testid={`ai-copy-${what}`}>
      {copied === what ? <Check size={13} /> : <Copy size={13} />}
      <span className="icon-btn-label">{copied === what ? 'Copied' : label}</span>
    </button>
  );
  const appRow = (app: AppKey, name: string, text: string, how: string) => {
    const r = apps[app];
    const ok = r.state === 'connected';
    const open = showCopy[app];
    const at = seen[app];
    // Set up is half of it: say whether the app has really talked to Simflate.
    const note = !ok ? r.note : r.note !== 'Connected' ? r.note : at ? `Connected · last ${ago(at)}` : `Set up · restart ${APP_NAME[app]} to connect`;
    const live = ok && (!!at || r.note !== 'Connected');
    return (
      <div className="ai-app" data-testid={`ai-app-${app}`}>
        <div className="ai-app-head">
          <b>{name}</b>
          <span className={`ai-app-note ${live ? 'good' : r.state === 'failed' || r.state === 'other' ? 'warn' : ''}`} data-testid={`ai-note-${app}`}>{live ? <><Check size={13} strokeWidth={2.5} aria-hidden />{note}</> : note}</span>
          <span className="grow" />
          {!ok && (
            <button className="btn small primary" disabled={r.state === 'working' || r.state === 'checking'} onClick={() => connect(app)} data-testid={`ai-connect-${app}`}>
              Connect
            </button>
          )}
          <button className="linkish" onClick={() => setShowCopy((c) => ({ ...c, [app]: !open }))}>
            {open ? 'Hide' : ok ? 'Copy instead' : 'By hand'}
          </button>
        </div>
        {open && (
          <div className="ai-copy">
            <div className="ai-copy-head">
              <span>{how}</span>
              {copyBtn(app, text)}
            </div>
            <pre>{text}</pre>
          </div>
        )}
      </div>
    );
  };
  const others = Object.entries(seen)
    .filter(([k]) => k.startsWith('other:'))
    .sort((a, b) => b[1] - a[1]);
  return (
    <div className="ai-connect" data-testid="ai-connect">
      <p className="muted small">AI apps on this computer (Claude, ChatGPT, Claude Code) can draw, inflate and render in Simflate. Nothing leaves this computer.</p>
      <div className={`ai-connect-switch${mcp.on ? ' done' : ''}`}>
        <span>
          <b>Allow AI control</b>
          <span className="muted small">
            {mcp.on ? `On · AI apps can work in Simflate · ${mcp.calls} call${mcp.calls === 1 ? '' : 's'}${mcp.last ? ` · last: ${mcp.last}` : ''}` : "Off · AI apps can't change anything"}
          </span>
        </span>
        <Toggle checked={mcp.on} onChange={(b) => void setMcp(b)} label="" testId="ai-connect-toggle" />
      </div>
      {mcp.error && <p className="check bad">{mcp.error}</p>}
      <DevRow />
      <div className="ai-step-title">AI apps</div>
      <div className="ai-apps">
        <p className="muted small">
          Connect each once; as many as you like can work at once.{!mcp.on && ' Connected apps start working when AI control is on.'}
        </p>
        {appRow('code', 'Claude Code', claudeCode, 'Run once in a terminal')}
        {appRow('desktop', 'Claude for desktop', desktop, 'Claude → Settings → Developer → Edit config: paste inside (merge with any "mcpServers" there), then restart Claude')}
        {appRow('chatgpt', 'ChatGPT for desktop', chatgpt, 'Add at the end of config.toml in the .codex folder in your user folder, then quit ChatGPT (from the tray too) and open it again')}
        <div className="ai-app">
          <div className="ai-app-head">
            <b>Other AI apps</b>
            <span className="ai-app-note">{others.length ? `last: ${others[0][0].slice(6)}, ${ago(others[0][1])}` : 'give them this address'}</span>
            <span className="grow" />
            {copyBtn('url', mcp.url, 'Copy address')}
          </div>
        </div>
      </div>
    </div>
  );
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** The pop-up an AI's request_dev_access shows: only a real click on Allow grants it. */
export function DevAccessDialog() {
  const ask = useDevAccess((d) => d.ask);
  if (!ask) return null;
  const answer = (ok: boolean) => {
    useDevAccess.setState({ ask: null, allowed: ok || useDevAccess.getState().allowed });
    ask.resolve(ok);
  };
  return (
    <div className="dialog-backdrop dim dev-ask-back">
      <div className="dialog dev-ask" role="alertdialog" aria-labelledby="dev-ask-title" onKeyDown={(e) => e.key === 'Escape' && answer(false)} tabIndex={-1} data-testid="dev-ask">
        <h3 id="dev-ask-title">Allow developer access?</h3>
        <p>
          <b>{ask.client || 'An AI app'}</b> wants to run its own code inside Simflate to look into a problem:
        </p>
        <blockquote>{ask.reason}</blockquote>
        <div className="dev-ask-cols">
          <div>
            <h4>While it's on, the AI can</h4>
            <ul className="dev-levels">
              <li>
                <Check size={14} strokeWidth={2.4} className="yes" />
                See the project, settings and files
              </li>
              <li>
                <Check size={14} strokeWidth={2.4} className="yes" />
                Change the project and settings
              </li>
              <li className="risk">
                <Check size={14} strokeWidth={2.4} className="yes" />
                Delete project parts and files
              </li>
              <li className="no">
                <X size={14} strokeWidth={2.4} />
                Change Simflate's program
              </li>
            </ul>
          </div>
          <div>
            <h4>Good to know</h4>
            <ul className="dev-notes">
              <li>Ends when Simflate closes</li>
              <li>AI switch shows DEV in red; end it in Settings</li>
              <li>Only if you asked the AI for help</li>
              <li>Save your work first</li>
            </ul>
          </div>
        </div>
        <div className="dev-ask-buttons">
          <button className="btn" autoFocus onClick={() => answer(false)} data-testid="dev-deny">
            Don't allow
          </button>
          <button
            className="btn danger"
            onClick={(e) => {
              // A person's click only: a script's click (isTrusted false) can't allow it.
              if (!e.nativeEvent.isTrusted) return;
              answer(true);
            }}
            data-testid="dev-allow"
          >
            Allow until Simflate closes
          </button>
        </div>
      </div>
    </div>
  );
}

/** Developer access on: say so in Settings, with a way to end it now. */
function DevRow() {
  const on = useDevAccess((d) => d.allowed);
  if (!on) return null;
  return (
    <div className="ai-dev-row" data-testid="dev-row">
      <span>
        <b>Developer access is on</b>
        <span className="muted small">The AI can run code inside Simflate until it closes</span>
      </span>
      <button className="btn small" onClick={() => useDevAccess.setState({ allowed: false })} data-testid="dev-end">
        End now
      </button>
    </div>
  );
}
