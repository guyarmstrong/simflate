#!/bin/bash
# Mac build with SketchUp's SDK bundled (paste from SketchUp, open and save
# .skp). Run on a Mac from the repo root. The SDK is Trimble's and stays out
# of git: put SDK_Mac.zip in vendor/sketchup-sdk/mac/ first.
#   scripts/mac-build-skp.sh                 universal app + dmg
#   scripts/mac-build-skp.sh --bundles app   just the .app
set -e
SDK=vendor/sketchup-sdk/mac
if [ ! -f "$SDK/SketchUpAPI.framework/Versions/A/SketchUpAPI" ]; then
  # unzip keeps the framework's symlinks (Versions/Current, Headers ...).
  (cd "$SDK" && unzip -q -o SDK_Mac.zip 'SketchUpAPI.framework/*')
fi
npx tauri build --target universal-apple-darwin --config src-tauri/tauri.sketchup-mac.conf.json "$@"
