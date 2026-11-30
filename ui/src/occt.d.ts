// occt-import-js (OpenCascade STEP / IGES reader) ships without types; state/models.ts types what it uses.
declare module 'occt-import-js' {
  const init: (options?: object) => Promise<unknown>;
  export default init;
}
