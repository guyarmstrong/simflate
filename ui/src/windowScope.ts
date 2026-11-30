// Which Simflate window this is. Guy's own window is "main"; an AI may open
// its own windows ("ai-1", "ai-2", …) through the AI connection (session 37)
// and drive them fully. An AI window keeps everything it saves apart from
// Guy's: its own autosave, forms, models and settings, so it never restores
// his work or writes over it (a new project there used to clear the shared
// model store). Imported first in main.tsx, before anything reads storage.

const params = new URLSearchParams(location.search);

/** This window's label for the AI connection ("main", or "ai-1" …). */
export const windowLabel: string = params.get('window') ?? 'main';
/** An AI's own window (opened by window_open). */
export const isAiWindow = windowLabel.startsWith('ai-');

/** Storage names in an AI window start with this (one per opening, so each starts empty). */
const PREFIX = isAiWindow ? `ai~${params.get('run') ?? Date.now()}~` : '';

if (isAiWindow) {
  // localStorage: every key under this window's prefix.
  const proto = Storage.prototype;
  const get = proto.getItem;
  const set = proto.setItem;
  const remove = proto.removeItem;
  proto.getItem = function (k: string) {
    return get.call(this, PREFIX + k);
  };
  proto.setItem = function (k: string, v: string) {
    set.call(this, PREFIX + k, v);
  };
  proto.removeItem = function (k: string) {
    remove.call(this, PREFIX + k);
  };
  // IndexedDB: every database under the prefix too.
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name: string, version?: number) {
    return version === undefined ? open.call(this, PREFIX + name) : open.call(this, PREFIX + name, version);
  };
  // Tidy what AI windows left behind more than a day ago.
  const DAY = 24 * 3600 * 1000;
  const old = (name: string) => {
    const m = /^ai~(\d+)~/.exec(name);
    return !!m && Date.now() - Number(m[1]) > DAY;
  };
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && old(k)) remove.call(localStorage, k);
    }
  } catch {
    /* storage blocked */
  }
  void indexedDB
    .databases?.()
    .then((dbs) => {
      for (const d of dbs) if (d.name && old(d.name)) indexedDB.deleteDatabase(d.name);
    })
    .catch(() => {});
}
