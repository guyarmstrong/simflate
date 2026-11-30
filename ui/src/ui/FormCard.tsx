// One form card, the same in the Forms tab and the File overview (Guy,
// session 35): a black screen with the picture on the right, the name and
// three lines (when · mesh · size, how it was made, what it came out as),
// and in the corner Save as .simform and Delete (with a question first).

import type { ReactNode } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { useApp } from '../state/store';
import { library, snapshotToFile } from '../library/library';
import type { Snapshot } from '../library/db';
import { fmt } from '../model/geometry';
import { saveFiles } from '../io/files';
import { scenes } from '../state/scenes';
import { FORM_EXT, formFileText } from '../io/simfiles';

export { FORM_EXT };

/** Bytes a form takes in a project file (as saved: base64, no smooth mesh). */
const formBytes = new WeakMap<Snapshot, number>();
export function bytesOf(s: Snapshot): number {
  let b = formBytes.get(s);
  if (b === undefined) {
    b = JSON.stringify(snapshotToFile(s)).length;
    formBytes.set(s, b);
  }
  return b;
}

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${Math.round(bytes / 1000)} KB`;
  return `${fmt(bytes / 1e6, 1)} MB`;
}

function when(t: number) {
  const d = new Date(t);
  const today = new Date();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === today.toDateString() ? `Today ${time}` : `${d.toLocaleDateString()} ${time}`;
}

const QUALITY: Record<string, string> = { draft: 'Draft', medium: 'Medium', final: 'Final', xfine: 'X fine' };

/** The card's three lines: when (and from which file), how it was made, what it came out as. */
export function formLines(snap: Snapshot, fromFile: boolean) {
  const s = snap.settings;
  const taken = [when(snap.created), QUALITY[s.quality] ?? s.quality, sizeText(bytesOf(snap)), !fromFile && snap.fileLabel ? `from ${snap.fileLabel}` : fromFile && snap.cameFrom ? `from ${snap.cameFrom}` : null].filter(Boolean).join(' · ');
  const made = [
    `P ${fmt(s.pressure, 0)}`,
    `${fmt(s.thicknessMm ?? 1, 2)} mm`,
    `Geo ${Math.round(s.character * 100)}`,
    s.platesOn ? `Plates ${fmt(s.plateThicknessMm)}` : null,
    s.fixOutline ? 'Fixed' : null,
    s.clampWhileInflating ? 'Clamped' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const result = snap.info ? `${fmt(snap.info.heightMm)} mm high · ${fmt(snap.info.volumeMl / 1000, 2)} L` : '';
  return { taken, made, result };
}

/** Save one form as its own file (.simform): the form exactly as stored in a
 *  project, plus where it came from, so it can be brought into another one. */
export async function exportForm(f: Snapshot) {
  const st = useApp.getState();
  const text = formFileText(f);
  const safe = f.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Form';
  try {
    const where = await saveFiles([{ name: `${safe}${FORM_EXT}`, data: text, type: 'application/json' }]);
    if (where) st.showToast(`Saved “${f.name}” as ${FORM_EXT} to ${where}`);
  } catch (e) {
    st.showToast(`Could not save the form: ${String((e as Error)?.message ?? e)}`);
  }
}

/** Delete a form from this file (it goes when the file is next saved), or take it off Recent. */
export function DeleteFormDialog({ form, fromFile, onClose }: { form: Snapshot; fromFile: boolean; onClose: () => void }) {
  const uses = fromFile ? scenes.usesOf(form.id) : 0;
  return (
    <div className="dialog-backdrop dim ov-ask" onPointerDown={onClose} onClick={(e) => e.stopPropagation()}>
      <div className="dialog ask" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="delete-form-dialog">
        <h3>{fromFile ? 'Delete this form from the file?' : 'Remove this form from Recent?'}</h3>
        <p className="muted small">
          {fromFile
            ? `“${form.name}” is removed from this file. Save the file to make it permanent; until then, closing without saving keeps it.`
            : `“${form.name}” is taken off the Recent list on this computer. Any file it was saved in keeps it.`}
          {uses > 0 ? ` It is used ${uses === 1 ? 'once' : `${uses} times`} in this file's scenes; those parts go too.` : ''}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              void library.remove(form.id);
              if (fromFile) {
                scenes.dropForm(form.id);
                useApp.getState().setProject({ dirty: true });
              }
              onClose();
            }}
            data-testid="delete-form-confirm"
          >
            {fromFile ? 'Delete form' : 'Remove'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The card's screen: picture, name (or a rename box), three lines, corner buttons. */
export function FormScreen({ snap, fromFile, name, onDelete, hideActions }: { snap: Snapshot; fromFile: boolean; name?: ReactNode; onDelete: () => void; hideActions?: boolean }) {
  const { taken, made, result } = formLines(snap, fromFile);
  return (
    <div className="snap-screen">
      {/* The picture floats on the right of a black screen; words on the left (Guy). */}
      {snap.thumbnail ? <img src={snap.thumbnail} alt="" /> : null}
      <div className="snap-text">
        {name ?? <span className="snap-name">{snap.name}</span>}
        <span className="snap-meta" title={taken}>
          {taken}
        </span>
        <span className="snap-meta" title={made}>
          {made}
        </span>
        {result && (
          <span className="snap-meta" title={result}>
            {result}
          </span>
        )}
      </div>
      {!hideActions && <div className="snap-actions" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" title={`Save this form as its own file (${FORM_EXT})`} aria-label={`Save ${snap.name} as ${FORM_EXT}`} onClick={() => void exportForm(snap)} data-testid="form-export">
          <Download size={14} />
        </button>
        <button className="icon-btn" title={fromFile ? 'Delete this form from the file' : 'Remove from Recent'} aria-label={`Delete ${snap.name}`} onClick={onDelete} data-testid="form-delete">
          <Trash2 size={14} />
        </button>
      </div>}
    </div>
  );
}
