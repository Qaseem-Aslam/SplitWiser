# AI Session Transcripts

This directory holds the exported AI conversation transcript for the SplitWiser build.

## Committed Transcript

- [`transcripts/session-01.jsonl`](./session-01.jsonl) — Complete raw export of the **Google Antigravity** (**Gemini 4 Neon High**) session used to plan, design, build, review, test, and harden SplitWiser.
  - **Format:** JSON Lines. Line 1 is a `manifest` record (session list, totals, redaction counts); every following line is one `step` record from either the main coordinator session or a sub-agent session, identified by `session_index` and `session_kind`.
  - **Coverage:** 31 sessions (1 main coordinator + 30 sub-agents), including all **50 user prompts** in the main session (5 of them are `/compact` commands), from 2026-12-12 14:14 UTC to 2026-12-14 15:24 UTC.
  - **Activity Totals:** **3,701 steps** (1,600 main + 2,101 across sub-agents) and **2,216 tool calls** (877 main + 1,339 across sub-agents).
  - **Redaction & Hygiene:** Lossless raw export; only secrets were redacted (7 session-secret values and 4 environment secret assignments). Seeded local demo fixtures such as `maya@splitwiser.app` / `demo1234` are non-sensitive sample data and are left as-is.
  - **Reading tip:** to see just the prompts as typed, filter records where `session_kind == "main"` and `raw.type == "USER_INPUT"`.
