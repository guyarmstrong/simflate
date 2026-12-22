// Asked when leaving a form whose material was changed in Forms (Guy,
// session 35): keep it on the form, keep it as a new form, or drop it.

import { useState } from 'react';
import { useApp } from '../state/store';
import { useLibrary } from '../library/library';
import { dropFormFinish, saveFormFinishAsNew, updateFormFinish } from '../state/formFinish';
import { useDragOffset } from './dragDialog';

export function FormFinishDialog() {
  const drag = useDragOffset();
  const ask = useApp((s) => s.finishAsk);
  const id = useApp((s) => s.formFinish?.id);
  const name = useLibrary((s) => s.snapshots.find((x) => x.id === id)?.name ?? 'this form');
  const [busy, setBusy] = useState(false);
  if (!ask) return null;

  const close = () => useApp.setState({ finishAsk: null });
  const go = async (keep: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await keep();
    } catch (e) {
      useApp.getState().showToast(`Could not keep the material: ${String((e as Error)?.message ?? e)}`);
      setBusy(false);
      return;
    }
    setBusy(false);
    close();
    ask.then();
  };

  return (
    <div className="dialog-backdrop dim" onPointerDown={close}>
      <div className="dialog ask wide" style={drag.style} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && close()} data-testid="form-finish-dialog">
        <h3 {...drag.handle}>You changed this form’s material</h3>
        <p className="muted small">
          “{name}” has a new material on screen. Update the form, save it as a new form (the original keeps its material), or leave the form as it was.
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={close} autoFocus data-testid="finish-cancel">
            Cancel
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => go(dropFormFinish)} data-testid="finish-drop">
            Don’t apply
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => go(saveFormFinishAsNew)} data-testid="finish-new">
            Save as new form
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => go(updateFormFinish)} data-testid="finish-update">
            Update form
          </button>
        </div>
      </div>
    </div>
  );
}
