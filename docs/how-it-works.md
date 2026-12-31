# How it works

So far this only proves that a phone can send a sale to the sheet (Milestone 1).

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page: a URL box, a key box and one button |
| `js/app.js` | Makes one fake sale, saves it on the phone, sends it, shows the answer |
| `apps-script/Code.gs` | Runs inside the Google Sheet. Checks the key and adds the sale's rows |
| `tests/` | Runs the page and the real `Code.gs` against a pretend sheet. `npm test` |

## One sale, from the tap to the sheet

1. The first tap makes a sale with a unique ID and saves it on the phone.
2. The page sends the key and the sale to the script URL.
3. The script checks the key. A wrong key stops here.
4. The script looks for the sale's ID in the sales tab. If it is there, nothing is written and the answer is "already in the sheet".
5. If not, all of the sale's rows are written at once.
6. The page shows the answer. With no answer, the sale stays on the phone, and the next tap sends the same ID, so it can't be added twice.
