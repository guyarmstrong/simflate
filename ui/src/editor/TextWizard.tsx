// Text wizard: type a few letters, pick a font from this computer, bold or
// not, the height of the capitals and the spacing between letters in mm.
// Each letter becomes a piece. Double-clicking text on the board opens it
// again with that text's settings (`start`) to edit it.

import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { listFonts, pickFace, textOutlineByLetter, type FontFamily, type TextOutline } from '../io/fonts';
import { spaceLetters } from '../model/text';
import { OutlinePreview } from './BodyWizard';
import { fmt } from '../model/geometry';
import { Toggle } from '../ui/controls';
import { useDragOffset } from '../ui/dragDialog';

export interface TextResult {
  outline: TextOutline;
  text: string;
  family: string;
  bold: boolean;
  height: number;
  /** Extra space between letters, mm. */
  spacing: number;
}

export type TextStart = Omit<TextResult, 'outline'>;

/** Kept for the next time the wizard opens. */
const last = { text: 'A', family: '', bold: true, height: 300, spacing: 0 };

export function TextWizard({ onOk, onCancel, start }: { onOk: (r: TextResult) => void; onCancel: () => void; start?: TextStart }) {
  const drag = useDragOffset();
  const init = start ?? last;
  const [fonts, setFonts] = useState<FontFamily[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(init.text);
  const [family, setFamily] = useState(init.family);
  const [bold, setBold] = useState(init.bold);
  const [height, setHeight] = useState(String(Math.round(init.height * 10) / 10));
  const [spacing, setSpacing] = useState(String(Math.round(init.spacing * 10) / 10));
  const [outline, setOutline] = useState<TextOutline | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listFonts()
      .then((f) => {
        setFonts(f);
        if (!f.some((x) => x.name === family)) setFamily(f.find((x) => x.name === 'Arial')?.name ?? f[0]?.name ?? '');
      })
      .catch((e) => setError(String((e as Error)?.message ?? e)));
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fam = fonts?.find((f) => f.name === family) ?? null;
  const hasBold = !!fam && pickFace(fam, true) !== null;
  const face = fam ? pickFace(fam, bold && hasBold) : null;
  const h = Number(height.replace(',', '.'));
  const sp = Number(spacing.replace(',', '.')) || 0;
  const letters = [...text.replace(/\s/g, '')].length;

  // Live preview (a short pause after typing).
  useEffect(() => {
    if (!face || !text.trim() || !(h > 0)) {
      setOutline(null);
      return;
    }
    let live = true;
    const id = setTimeout(() => {
      setBusy(true);
      textOutlineByLetter(face, text, h)
        .then((o) => live && (setOutline(o), setError(null)))
        .catch((e) => live && setError(String((e as Error)?.message ?? e)))
        .finally(() => live && setBusy(false));
    }, 150);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [face, text, h]);

  const ok = !!outline && outline.contours.length > 0 && !busy;
  // As it will be on the board: the letters spread by Spacing.
  const shown = outline ? (outline.letters ? spaceLetters(outline.contours.map((pts) => ({ pts, closed: true })), outline.letters, sp).map((c) => c.pts) : outline.contours) : undefined;
  const all = shown?.flat() ?? [];
  const width = all.length ? Math.max(...all.map((p) => p[0])) - Math.min(...all.map((p) => p[0])) : 0;

  return (
    <div className="dialog-backdrop dim" onPointerDown={onCancel}>
      <form
        className="dialog wizard" style={drag.style}
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok || !outline) return;
          Object.assign(last, { text, family, bold, height: h, spacing: sp });
          onOk({ outline, text, family, bold: bold && hasBold, height: h, spacing: sp });
        }}
        data-testid="text-wizard"
      >
        <h3 {...drag.handle}>{start ? 'Edit text' : 'Text'}</h3>
        <input className="wiz-text" value={text} onChange={(e) => setText(e.target.value)} autoFocus onFocus={(e) => e.target.select()} placeholder="Type a few letters" maxLength={24} aria-label="Text" />
        {letters > 1 && (
          <p className="wiz-warn">
            <AlertTriangle size={13} /> Each letter is its own piece: {letters} letters may take a long time to inflate.
          </p>
        )}
        <label className="field wide">
          <span>Font</span>
          <select value={family} onChange={(e) => setFamily(e.target.value)} disabled={!fonts} aria-label="Font">
            {!fonts && <option>Loading fonts…</option>}
            {fonts?.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <div className={`wiz-bold${hasBold ? '' : ' off'}`}>
          <Toggle checked={bold && hasBold} onChange={(b) => hasBold && setBold(b)} label={fam && !hasBold ? 'Bold (not in this font)' : 'Bold'} />
        </div>
        <label className="field">
          <span>Height</span>
          <input value={height} onChange={(e) => setHeight(e.target.value)} inputMode="decimal" aria-label="Letter height" />
          <em>mm</em>
        </label>
        <p className="dialog-note">Height of the capital letters. Scale it on the board afterwards with the Height box.</p>
        <label className="field">
          <span>Spacing</span>
          <input value={spacing} onChange={(e) => setSpacing(e.target.value)} inputMode="decimal" aria-label="Letter spacing" data-testid="text-spacing" />
          <em>mm</em>
        </label>
        <p className="dialog-note">Extra space between the letters (letters that touch become one piece).</p>
        <OutlinePreview contours={shown} />
        <p className="wiz-size">{outline ? `${fmt(width)} mm wide` : ' '}</p>
        {outline?.missing && <p className="wiz-warn">Not in this font, left out: {outline.missing}</p>}
        {error && <p className="wiz-warn">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!ok}>
            OK
          </button>
        </div>
      </form>
    </div>
  );
}
