---
title: Codebase Connections & Symbols
aliases: ["connections", "symbols", "calls"]
tags: [ainish/wiki/connections, ainish/wiki/generated]
up: "[[README]]"
generated: 2026-12-19T03:43:36.720229+00:00
source_commit: 17c217b
decision_source: structural
---
# 02. Codebase Connections & Symbols — local-router

## 1. Component Linkage & Call Graph
Codebase components in `local-router` communicate across well-defined interfaces and CLI surfaces (`bin/ainish-coder`, `bin/ainish-context`, `src/context/engine.py`).

## 2. Cross-Cutting Concerns
- **PQC Secrets Decoupling:** Cryptographic operations are isolated from application logic through FIPS 203/204/205 tools (`pqc-secrets`).
- **Graph-First Knowledge Retrieval:** `.agents/wiki/*.md`, `AGENTS.md`, `llms.txt`, and `.agents/{comms,federation,memories,plans,suggestions,tasks}` are compiled into `.agents/rag/wiki-graph.json` and walked over section nodes, wikilinks, and shared vocabulary (no embedding model or vector store).
- **Rules Synchronization:** Rules and agent contracts propagate outward from `ainish-coder` to target repositories via `--rules` deployment.

## Related

[[01-architecture]], [[03-security-and-governance]], [[04-improvements-and-debt]], [[05-research-and-intelligence]], [[06-marketing-and-positioning]]
