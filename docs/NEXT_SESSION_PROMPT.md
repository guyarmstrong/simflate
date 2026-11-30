Continue Simflate, session 53. Project: D:\Gaia\Projects\Stephen Newby\Sheet Metal Inflation Simulator v2, branch v2-thickness.

Read first: CLAUDE.md, docs/HANDOFF.md (top: "SESSION 53: START HERE"), the latest BUILD_LOG entry, docs/VERSIONS.md.

THIS SESSION: release Simflate 1.2.0 to Steve. Guy's five, in order (details in the handoff):
1. Test session 52's untested fixes (group bounds, text labels, undo per AI call, saved-form animation message, tool-list notices) in an AI window, Fast V2 without collisions, Draft.
2. Steve's older 1.1.3 files open correctly.
3. Save and reopen a .simflate with scenes, environments, CAD (STEP), imported HDRI and labels: nothing dropped.
4. Windows installer 1.2.0 into "Simflate 1.2 installers" (keep the 1.1 installers: Steve's fallback), install, launch, inflate, render, scripts/mcp-validate.py --steel.
5. Mac build via the public copy (gitleaks first), then test on Guy's Mac over SSH (ask him for the host).
Fix only what is essential; list the rest for Guy.

Working method: Guy's dev window (npm run app; Node 22 on PATH; check it is running and owns port 47830 first: an installed Simflate can take the port). Rust or tauri.conf edits restart his window: tell him first. Test copies in AI windows, closed after. Several helpers are fine when nothing else heavy runs; give them separate areas. Tests on the cheap solver, few tokens, short updates. Commit small steps with the Co-Authored-By line. No em dashes in UI text. Keep "Ring plaza.simflate" untouched.
