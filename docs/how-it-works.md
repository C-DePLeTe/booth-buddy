# How it works

So far the page can send one fake sale to the sheet (Milestone 1). The script can also list the booths and read a booth's setup tab, but the page doesn't use that yet.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page: a URL box, a key box and one button |
| `js/app.js` | Makes one fake sale, saves it on the phone, sends it, shows the answer |
| `apps-script/Code.gs` | Runs inside the Google Sheet. Checks the key, then does the one action asked for (below) |
| `tests/` | Runs the page and the real `Code.gs` against a pretend sheet. `npm test` |

## What the page can ask the script

Every request carries the key and an `action`. A wrong key gets nothing back.

| Action | Answer |
| --- | --- |
| `booths` | The names of all tabs ending in ` SETUP` |
| `pull` | One booth's settings, bundles and promos. If a cell can't be read, only an error naming the tab and row. Writes nothing |
| `send` | Adds one sale |

## One sale, from the tap to the sheet

1. The first tap makes a sale with a unique ID and saves it on the phone.
2. The page sends the key and the sale to the script URL.
3. The script checks the key. A wrong key stops here.
4. The script looks for the sale's ID in the sales tab. If it is there, nothing is written and the answer is "already in the sheet".
5. If not, all of the sale's rows are written at once.
6. The page shows the answer. With no answer, the sale stays on the phone, and the next tap sends the same ID, so it can't be added twice.
