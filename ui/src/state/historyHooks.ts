// Filled in by the AI connection (kept apart to avoid an import loop): is
// the AI making changes right now, and as what (History panel, Scenes undo).
export const historyHooks: { aiActing: () => boolean; aiTool: () => string; aiJob: () => string } = {
  aiActing: () => false,
  aiTool: () => '',
  aiJob: () => '',
};
