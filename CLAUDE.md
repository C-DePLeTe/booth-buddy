# BoothBuddy: working rules

These go before the global rules where they differ.

## Start here
- `SPEC.md` (the product rules) and `worklog/` (status, decisions, design) are git-ignored: they only exist on the owner's PC. Read `worklog/STATUS.md` and `worklog/QUESTIONS.md` first.
- `docs/how-it-works.md` explains the code. Keep it current.

## Building
- Ask all questions up front, then build to the end without stopping between parts. Come back when it can be tested.
- Plain JavaScript, HTML and CSS. No framework, no TypeScript, no build step.
- `js/rules.js` holds the math, without screen code, storage or clock. `apps-script/Code.gs` runs inside Google Sheets.
- A sale must never get lost, doubled or miscounted. Everything that is sent must be safe to send again.

## Public repo
- Made-up names, codes, dates and prices only, in code, tests, docs, commits and PRs. Never the key, the script URL, a sheet ID or real sales. Search the diff for them before each commit.

## Branches and PRs
- One branch and one PR per part. A part that builds on an unmerged one is stacked: its PR goes into that branch.
- Claude may push its own branches and open PRs. Never push to `main` and never merge: that is the owner's.
- Stacked PRs are merged newest first, down to the one that goes into `main`. The other way round, the later ones never reach `main`.
- `main` is the live page. If the script changed too, it has to be deployed by hand right after merging, as a new version of the same deployment.

## Testing
- `npm test` runs everything against a pretend sheet, in about 15 seconds. It has to pass before each commit.
- For each important rule, break the code on purpose and see a test fail.
- When a file of the page changes, `npm test` says which VERSION to put in `sw.js`.
- Say what was tested and what is only assumed. The pretend sheet is not Google Sheets.

## Subagents
- For bigger work: write down how the parts fit together first, then let agents build in parallel, each in its own worktree with its own files.
- Before a merge, a fresh agent reviews the whole result, and the fixes that follow from it too.
