# AI Session Transcripts

This directory holds the exported AI conversation transcript for the SplitWiser build.

## Committed Transcript

- [`transcripts/session-01.md`](./session-01.md) — Complete exported transcript of the **Google Antigravity** (**Gemini 4 Neon High**) session used to plan, design, build, review, test, and harden SplitWiser.
  - **Coverage:** All **37 user turns**, **99 coordinator replies**, and all **20 sub-agent sessions** exported in full across Part 1 (main coordinator session) and Part 2 (complete sub-agent transcripts).
  - **Activity Totals:** **2,607 raw steps** (1,111 main + 1,496 across 20 sub-agents) and **1,543 tool calls** (610 main + 933 across 20 sub-agents).
  - **Redaction & Hygiene:** Secrets, personal access tokens, cookies, and private credentials have been scrubbed (seeded local demo fixtures such as `maya@splitwiser.app` / `demo1234` are non-sensitive sample data). Raw source-file read dumps are omitted for readability because all source files live directly in this repository.
