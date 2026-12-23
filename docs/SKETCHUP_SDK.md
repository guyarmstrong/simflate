# SketchUp SDK — the one manual download

Writing a native `.skp` file needs Trimble's **SketchUp C SDK**. It's free, but
Trimble asks you to sign in and accept their terms, so it can't be downloaded
automatically.

## Steps (about 5 minutes)

1. Go to the SketchUp developer site (search "SketchUp C API SDK download",
   it's on `developer.sketchup.com`) and sign in with a Trimble ID (free).
2. Read the SDK terms. The question to check: **may we bundle the SDK's runtime
   library (`SketchUpAPI.dll` on Windows, a framework on Mac) inside our own
   in-house app?** For an in-house tool that is very likely fine.
3. Download the **Windows** SDK (and the Mac one if you'll build for Mac).
4. Unzip it into this project at:

   ```
   vendor/sketchup-sdk/
   ```

   so that you have e.g. `vendor/sketchup-sdk/headers/` and
   `vendor/sketchup-sdk/binaries/`.
5. Tell Claude "the SketchUp SDK is in place". Claude will write a test cube in
   SketchUp 2020 format and show you how to open it.

`vendor/sketchup-sdk/` is excluded from git, so Trimble's files are never
uploaded anywhere.

## If the terms don't allow it

BlownSim falls back to **Collada (.dae)**, which SketchUp 2020+ imports
natively. You lose soft/smooth edge flags and nested groups, but the shape is
identical.

## Mac (Simflate 2.0)

- The Mac SDK (`SDK_Mac.zip`) goes in `vendor/sketchup-sdk/mac/`. Unzip it
  **on the Mac** (`unzip` keeps the framework's symlinks; Windows breaks them).
- `SketchUpAPI.framework` is loaded when first needed (libloading, like the
  DLL on Windows: `sketchup.rs` `load_sdk`). It finds its own libraries through
  its rpath (`@loader_path/Libraries`). Looked for in the app's
  `Contents/Frameworks/`, then in `vendor/sketchup-sdk/mac/` (dev).
- Bundled with `scripts/mac-build-skp.sh` (adds `src-tauri/tauri.sketchup-mac.conf.json`:
  `bundle.macOS.frameworks`). The plain build (GitHub, public copy) has no SDK:
  there the app saves `.dae` as before, because the SDK must not go into the
  public repo.
- **Release builds with the SDK (s80):** `.github/workflows/build-mac-full.yml` on the
  public copy. Steps: lock `SDK_Mac.zip` (`openssl enc -aes-256-cbc -pbkdf2 -iter 200000
  -md sha256 -pass file:docs/private/skp-build-pass.txt`), upload as release `skp-input`
  (prerelease), `node scripts/publish-public.mjs`, `gh workflow run build-mac-full.yml -R
  guyarmstrong/simflate --ref main`, download, unlock the `.dmg.enc` with the same
  command plus `-d`, then delete the artifact and `gh release delete skp-input
  --cleanup-tag`. The password file must have no line ending (a stray CR broke the
  first run).
- The 2026 Mac SDK is **Apple silicon only** (arm64). On Intel Macs the app
  says so and falls back to `.dae` for saving (`sketchup_ready`).
- Paste: SketchUp for Mac's pasteboard type isn't documented. The Mac reader
  tries types naming SketchUp / skp, then any other app's own type (an old
  style name such as `Sketchup_Data` appears as a `dyn.` type), then a copied
  `.skp` file, and finds the `.skp` inside by its header (`FF FE FF 0E` +
  "SketchUp Model" in UTF-16). To see the real type: copy a group in SketchUp,
  then in Terminal `osascript -e 'clipboard info'`, or
  `cargo test -p blownsim pasteboard_from_sketchup -- --ignored --nocapture`.
- Terms: Trimble's developer terms (online, linked from the SDK). The SDK is
  meant for "third party standalone applications" reading and writing .skp;
  we bundle the runtime only, in the in-house app, as on Windows.
