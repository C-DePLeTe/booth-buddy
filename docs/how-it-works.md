# How it works

The page can pull a booth from the sheet and list what is left of everything (Milestone 2). Selling comes next.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page and its look |
| `js/app.js` | Draws the screen and reacts to taps |
| `js/rules.js` | The math: what is on sale and what is left. No screen code |
| `js/store.js` | Saves on the phone |
| `js/sync.js` | Sends requests to the sheet script |
| `apps-script/Code.gs` | Runs inside the Google Sheet. Checks the key, then does the one action asked for (below) |
| `tests/` | Runs the page and the real `Code.gs` against a pretend sheet. `npm test` |

## What the page can ask the script

Every request carries the key and an `action`. A wrong key gets nothing back.

| Action | Answer |
| --- | --- |
| `booths` | The names of all tabs ending in ` SETUP` |
| `pull` | Everything about one booth (below). If a cell can't be read, only an error naming the tab and row. Writes nothing |
| `send` | Adds one sale. The page doesn't use it yet |

## What a pull brings back

| Part | What it holds |
| --- | --- |
| `booth`, `bundles`, `promos` | The three tables of the setup tab |
| `items` | Every item to sell, with its starting stock. Promo rows are left out |
| `kuji` | The pull and the prizes, or nothing if the booth has no kuji |
| `fanService` | Films in total and films wasted, and the services. The free one is included because it uses a film |
| `used` | How many of each code and type are in the sales tab, leaving out UNDONE |
| `skipped` | Rows with a name but no code, so the page can mention them |

The script doesn't work out what is left. It sends the counts, and `rules.js` does the math, because the phone also knows about sales that aren't sent yet.

## One pull, from the tap to the list

1. The first time, the page asks for the script URL and the key. It remembers them once they work.
2. The page asks for the booths, and you pick one.
3. The page asks for everything about that booth, and `checkBooth` looks for mistakes, such as a bundle without items.
4. Any problem is shown, and the phone keeps what it had.
5. If all is well, the pull is saved on the phone. Reopening the page shows it, with or without signal.
