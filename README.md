# To-dos for Cindy

A right-sidebar Cindy plugin that shows the Kiteline to-do ledger, lets you add notes, mark items as planned / in progress / done, and jump back to the earliest related message in the current Cindy task.

## Features

- Live reads ~/.ccpulse/agent-todos.json from the Kiteline desktop app.
- Compact single-line actions: Plan / Now / Done / Note / Open / Expand.
- Done items move to the bottom and stay visible; Undone re-registers them as pending with the original title and body.
- Notes are stored in the plugin's own key-value storage.
- Open uses a message anchor (cindy://session/<task>?message=<clientId>) to jump to the earliest relevant user message in the current task.
- Falls back to the bundled todos.json snapshot if the live ledger is unavailable.

## Requirements

- Cindy desktop 0.1.192 or newer.
- Kiteline desktop app on the same computer, with its local ledger at ~/.ccpulse/agent-todos.json.
- Plugin permissions declared in ghost.json: agent.observe, agent.hostTools: terminal and history.

## Install

1. Download the .cindy package from the latest GitHub release.
2. In Cindy, import the package and enable the plugin.
3. Approve the declared permissions when prompted.
4. Open the To-dos tab in the right sidebar.

## Notes

- The plugin is a control surface for the local Kiteline ledger; it does not replace Kiteline.
- Marks are written back through ccpulse-watch.py todo, so Kiteline and the panel stay in sync.
- The tracked todos.json is an empty fallback. The live data comes from Kiteline.
