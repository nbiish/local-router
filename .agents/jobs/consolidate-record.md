---
name: consolidate-record
status: active
harness: ainish-coder
profile: deterministic-rollup (zero LLM calls)
cadence: on demand, or when any folder exceeds 3 originals
prompt: >
  For each of .agents/{memories,comms,tasks,suggestions,plans}: protect the 3 newest records,
  deterministically roll up the rest into consolidates.<period>.md with exact source citations,
  verify the written digest on disk (fail-closed), and only then remove replaced originals.
tooling: ainish-coder --context-consolidate, ainish-coder --context-digest
purpose: The coordination folders stay small enough to review without losing what they recorded.
owner: operator
---

# consolidate-record

## What it does

Deterministically parses aged records (beyond the 3 newest chronological originals per folder)
into one cited `consolidates.<period>.md` digest per folder. Preserves:
- `memories`: `- HH:MM ...` bullets (`[RESOLVED]` → Accomplished, open facts → Insights), deduplicated
- `comms`: `### [...]` entry headers, `status`, `objective`
- `tasks`: title, `status`, `branch`, `plan:`, `objective`
- `plans`: `ainish/plan/v1` frontmatter, §1 Problem line, §5 done/open todo counts, verbatim unchecked `- [ ]` lines
- `suggestions`: title, status, summary

## Why deterministic instead of Hermes profiles

The prior 4-profile Hermes panel ran 52 calls / 31 minutes for a `partial` result (`.agents/rag/consolidate-last-run.json`)
and 36 calls / 16 minutes updating 0/6 wiki pages (`.agents/rag/wiki-review-last-run.json`).
Deterministic rollup runs in under 1 second, never truncates, never invents claims, and verifies
every `sources:` entry is present in both frontmatter and body before unlinking any original.

## How to run it by hand

```bash
ainish-coder --context-consolidate --dry-run         # preview planned rollups; writes nothing
ainish-coder --context-consolidate --folder comms    # one folder
ainish-coder --context-consolidate                   # all five
```

## Reviewing, checking off, and pruning digest items

```bash
ainish-coder --context-digest --review                         # read-only CoD inventory
ainish-coder --context-digest --folder plans --check plans:2   # mark item `- [x]`
ainish-coder --context-digest --folder plans --uncheck plans:2 # revert `- [x]`
ainish-coder --context-digest --folder plans --prune --dry-run # preview removal of ONLY `- [x]` items
ainish-coder --context-digest --folder plans --prune           # remove checked items and refresh graph
```
