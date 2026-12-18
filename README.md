# To-dos for Cindy

A right-sidebar To-dos panel for Cindy. Cindy plugin KV is the source of truth; todo operations sync one-way to the local Kiteline ledger.

## Architecture

- Source of truth: Cindy plugin KV (ghost-kv).
- First run: if the KV store is empty, the plugin imports the Kiteline local ledger once and stores the Kiteline ref/session mapping.
- Subsequent loads: the panel reads only the Cindy KV store, not the Kiteline ledger.
- Operations: Plan / Now / Done / Undone update the KV first, then sync to Kiteline through ccpulse-watch.py.
- If Kiteline is absent, the panel still works as a Cindy-local To-dos list.

## Features

- Compact single-line actions: Plan / Now / Done / Note / Open / Expand.
- Done items stay at the bottom; Undone restores them as pending.
- Per-item notes are stored in Cindy plugin KV.
- Open jumps to the earliest related message in the current Cindy task.
- Optional one-time import from the Kiteline ledger.

## Requirements

- Cindy desktop 0.1.192 or newer.
- Kiteline desktop app is optional. If present, the first run imports its ledger and subsequent status changes sync to it.
- Plugin permissions: agent.observe, agent.hostTools: terminal and history.

## Install

1. Download the .cindy package from the latest GitHub release.
2. Import it into Cindy and enable the plugin.
3. Approve the declared permissions.
4. Open the To-dos tab in the right sidebar.
