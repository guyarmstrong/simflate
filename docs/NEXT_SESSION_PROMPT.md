Continue Simflate, session 55. Project: D:\Gaia\Projects\Stephen Newby\Sheet Metal Inflation Simulator v2, branch v2-thickness.

Read first: CLAUDE.md, docs/HANDOFF.md (top: "SESSION 55: START HERE"), the latest BUILD_LOG entry.

State: 1.2.1 built (ChatGPT connect row, last-connected status). Windows installed and ChatGPT verified; Mac dmg built but not tested (test Mac was unreachable). Start with the Mac test if Guy has the Mac on, else ask Guy what is next.

Working method: Guy's dev window (npm run app; Node 22 on PATH; check it owns port 47830 first: the Claude desktop app can start a hidden installed Simflate that takes it). Rust or tauri.conf edits restart his window: tell him first. Test copies in AI windows, closed after. Mac over SSH: memory simflate-mac-ssh (never replace /Applications over SSH). Commit small steps with the Co-Authored-By line. No em dashes in UI text.
