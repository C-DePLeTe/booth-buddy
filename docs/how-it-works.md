# How it works

The page can pull a booth from the sheet, sell from it with promos, kuji prizes and changed prices, undo sales, change the starting stock, and send everything back. Once it has been opened, it also opens without signal (Milestone 7).

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page and its look |
| `js/app.js` | Draws the screen and reacts to taps |
| `js/rules.js` | The math: what is on sale, what is left, promos, totals, and what is waiting to be sent. No screen code |
| `js/store.js` | Saves on the phone |
| `js/sync.js` | Sends requests to the sheet script |
| `sw.js` | Keeps a copy of the page on the phone, so it opens without signal. Its VERSION has to change when a file does; `npm test` says what to put |
| `manifest.webmanifest`, `icons/` | The name and icon when it is added to the home screen |
| `apps-script/Code.gs` | Runs inside the Google Sheet. Checks the key, then does the one action asked for (below) |
| `tests/` | Runs the page and the real `Code.gs` against a pretend sheet. `npm test` |

## What the page can ask the script

Every request carries the key and an `action`. A wrong key gets nothing back.

| Action | Answer |
| --- | --- |
| `booths` | The names of all tabs ending in ` SETUP` |
| `pull` | Everything about one booth (below). If a cell can't be read, only an error naming the tab and row. Writes nothing |
| `send` | Makes a list of changes and says for each one if it is done. Also gives the new `used` counts |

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

1. The first time, the page asks for the script URL and the key. It remembers them once they work. If you change the URL while something is waiting to be sent, it warns first, because that would go into the new sheet.
2. The page asks for the booths, and you pick one.
3. The page asks for everything about that booth, and `checkBooth` looks for mistakes, such as a bundle without items.
4. Any problem is shown, and the phone keeps what it had.
5. If all is well, the pull is saved on the phone. Reopening the page shows it, with or without signal.

## One sale, from the tap to the sheet

1. Each tap on + or − changes the open sale, which is saved on the phone right away.
2. Save sale turns it into rows, one for each line in the sales tab, and gives it a unique ID.
3. UPDATE SHEET sends what is waiting, 10 changes at a time. Before sending, the phone notes that it tried.
4. The script checks the key and waits its turn, so two requests can't write at the same time.
5. If the sale's ID is already in the sales tab, nothing is written and the answer is "done". If not, all its rows are written at once.
6. Every send has a number. If an old one arrives after a newer one, the script refuses it, so it can't bring back a sale that was undone meanwhile.
7. The phone clears only what is done. With no answer everything stays, and pressing again can't add a sale twice.

Promos are found in the open sale by item name, and only for items at their normal price. They end up as rows too: a PROMO row with a negative price, a FREE row in place of the cheapest one, or a SET row in place of the items, as the setup tab says. For FREE, every matching fan service has to use as many films as the free one, or the films would be counted wrong.

Kuji prizes can be picked before or after saving, one for each pull. If a sent sale's prizes change, the script marks the old PRIZE rows UNDONE and adds the new ones. If the answer got lost, the prizes stay waiting until the sheet confirms them, even if they were put back meanwhile.

Starting stock only changes when you change it, never because of a sale. The phone sends the old and the new number. The script changes the cell only if it still holds the old one, and then adds a row to the STOCK LOG tab, which it creates the first time. If someone changed the cell meanwhile, nothing is overwritten and the page asks which number is right.

Undo marks the sale on the phone. If the sheet may already have it, the next UPDATE SHEET marks its rows UNDONE there; rows are never deleted. That includes a sale whose answer got lost. A sale that was never sent is simply not sent. A second undo within half a second is ignored, because it is a double tap.

Left = starting stock − used in the sheet − used by sales that aren't sent yet + given back by undos that aren't sent yet. After a send, the sheet's new counts replace the old ones.
