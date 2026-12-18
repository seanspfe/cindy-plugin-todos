# To-dos 1.5.2

A right-sidebar To-dos panel for Cindy, backed by the local Kiteline ledger.

## Changes in 1.5.2

- Open now resolves the current Cindy task generically; no project-specific fallback.
- Public package is sanitized: no audit data or infrastructure names are bundled.

## Features

- Live reads ~/.ccpulse/agent-todos.json from Kiteline desktop.
- Plan / Now / Done actions with colours.
- Done items stay at the bottom; Undone restores them as pending with the original title and body.
- Per-item notes stored in plugin KV.
- Open jumps to the earliest related message in the current Cindy task.
- Falls back to the bundled snapshot when the live ledger is unavailable.

## Install

1. Download audit-todos-1.5.2.cindy.
2. Import it into Cindy and enable the plugin.
3. Approve the declared permissions.
4. Open the To-dos tab in the right sidebar.

Requires Cindy 0.1.192+ and the Kiteline desktop app on the same computer.
