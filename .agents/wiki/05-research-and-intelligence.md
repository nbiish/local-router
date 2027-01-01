---
title: Research & Intelligence
aliases: ["research", "intelligence", "sources"]
tags: [ainish/wiki/research, ainish/wiki/generated]
up: "[[README]]"
generated: 2026-12-19T03:43:36.720537+00:00
source_commit: 17c217b
decision_source: structural
---
# 05. Research & Intelligence — local-router

## 1. Retrieval Architecture
- **Graph-First Corpus:** `.agents/wiki/*.md`, `AGENTS.md`, `llms.txt`, `.agents/{comms,federation,memories,plans,suggestions,tasks}`, `.agents/templates/`, `research/`, and staged learned skills.
- **No Vector Store:** The EmbeddingGemma-2 / LanceDB subsystem was retired and deleted on 2026-11-12; retrieval runs deterministically on the compiled wiki knowledge graph.

## 2. Context Priming & Consolidation Protocol
- **Elephant-Goldfish Model (EGM):** `context-elephant` (Hermes profile) synthesizes session-aware continuity; `goldfish` (`pi` agent) runs stateless 3-step comprehension, antagonistic, and readiness review.
- **Consolidation Panel:** Four specialized Hermes profiles (`consolidate-elephant`, `consolidate-goldfish`, `consolidate-archivist`, `consolidate-structural`) distill aged coordination records into rolling digests and keep `.agents/wiki/` current.

## Related

[[01-architecture]], [[02-codebase-connections]], [[03-security-and-governance]], [[04-improvements-and-debt]], [[06-marketing-and-positioning]]
