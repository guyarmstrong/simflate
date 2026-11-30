// Session 48 (Guy): the standard "save changes?" question, asked BEFORE New,
// Open or closing changes anything. window.confirm doesn't wait in the
// desktop app (Tauri answers it at once), so New and Open went ahead whatever
// was pressed and Cancel did nothing.

import { useApp } from '../state/store';
import { isDesktop } from './files';
import { saveProject } from './project';

/** True when it's fine to go on: nothing unsaved, saved now, or "Don't Save".
 *  False on Cancel, or when the Save dialog itself is cancelled or fails.
 *  `action` finishes the question: "starting a new project", "opening another project", "closing". */
let asking = false;

export async function okToLeave(action: string): Promise<boolean> {
  const st = useApp.getState();
  if (!st.project.dirty) return true;
  // One question at a time: a second request while it shows is ignored.
  if (asking) return false;
  asking = true;
  try {
    return await ask(action);
  } finally {
    asking = false;
  }
}

async function ask(action: string): Promise<boolean> {
  const st = useApp.getState();
  const file = `${st.project.name} Rev ${st.project.rev}`;
  let answer: string;
  if (isDesktop) {
    const { invoke } = await import('@tauri-apps/api/core');
    answer = await invoke<string>('ask_save_changes', { file, action });
  } else {
    // A browser's confirm does wait: OK saves (a download), Cancel stops.
    answer = window.confirm(`Save the changes to “${file}” before ${action}? Cancel leaves everything as it is.`) ? 'save' : 'cancel';
  }
  if (answer === 'cancel') return false;
  if (answer === 'discard') return true;
  try {
    const where = await saveProject('save');
    if (!where) return false;
    useApp.getState().showToast(`Saved to ${where}`);
    return true;
  } catch (e) {
    useApp.getState().showToast(`Not saved: ${String((e as Error)?.message ?? e)}`);
    return false;
  }
}
