# AI Session Transcripts

This directory holds the exported AI conversation transcript for the SplitWiser build.

## Committed Transcript

- [`transcripts/session-01.md`](./session-01.md) — Complete exported transcript of the **Google Antigravity** (**Gemini 4 Neon High**) session used to plan, design, build, review, test, and harden SplitWiser.
  - **Coverage:** All **39 user turns**, **110 coordinator replies**, and all **22 sub-agent sessions** exported in full across Part 1 (main coordinator session) and Part 2 (complete sub-agent transcripts).
  - **Activity Totals:** **2,859 raw steps** (1,243 main + 1,616 across 22 sub-agents) and **1,686 tool calls** (683 main + 1,003 across 22 sub-agents).
  - **Redaction & Hygiene:** Secrets, personal access tokens, cookies, and private credentials have been scrubbed (seeded local demo fixtures such as `maya@splitwiser.app` / `demo1234` are non-sensitive sample data). Raw source-file read dumps are omitted for readability because all source files live directly in this repository.
