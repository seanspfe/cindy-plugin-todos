# To-dos 1.6.1

A right-sidebar To-dos panel for Cindy. Cindy plugin KV is the source of truth; operations sync one-way to the Kiteline ledger.

## Changes in 1.6.1

- The panel reads todo items and statuses from Cindy plugin KV, not directly from Kiteline on every load.
- First run imports the Kiteline ledger once and stores the Kiteline ref/session mapping.
- Plan / Now / Done / Undone changes are written back to Kiteline through ccpulse-watch.py.
- Notes and the completed list are stored in Cindy plugin KV.
- Message-level Open still jumps to the earliest related message in the current Cindy task.

## Install

1. Download audit-todos-1.6.1.cindy.
2. Import it into Cindy and enable the plugin.
3. Approve the declared permissions.
4. Open the To-dos tab in the right sidebar.

Requires Cindy 0.1.192+. Kiteline is optional; if present, the first run imports its local ledger and subsequent changes sync to it.

1.7.0: Notes can be collapsed/expanded; done items default to collapsed notes.

1.7.1: Note editor starts taller and supports vertical drag resizing.
