# Akurati accounts and guide

A small static website for Akurati Fine Jewellery, served by GitHub Pages.

This folder is all of Akurati in one place. The website is the git repo (kaustiki/akurati-jewllery, public; the
site is https://kaustiki.github.io/akurati-jewllery/). `reference/` holds the brand workspace that used to be the
`vajra` folder (designs, CAD, the Odoo shop and its scripts, custom orders, guides, logo, naming, the image tools;
see `reference/README.md`). It is git-ignored: never committed, never published, never part of the site.

## The workbook is the master; the site shows it

The accounts live in one Excel workbook, `docs/Akurati accounts.xlsx`, kept on this computer only (`docs/` is
git-ignored). Its sheets, in order:

1. **Products**: each piece, what it is made of, what it cost, and the price to quote at today's gold rate.
2. **Vendor & gold**: the account with the maker: gold bought and used (in grams of 99.5% gold), bills, payments.
3. **Sales**: one row for each piece sold.
4. **Pictures**: the maker's drawings, quotes, bills and photos, by product.
5. **Gold & diamond info**: purity, how the maker bills, rate conversions, the maker's words, what each heading means.

The website has the same five tabs. Tabs 1 to 4 open only with the password; tab 5 is the picture guide "Gold and
diamond words" for everyone, with the workbook's own figures added above it once unlocked.

Nothing typed on the site is saved. The gold rate and the markup on the Products tab can be changed to try out a
price; a reload goes back to the workbook's figures. Every lasting change is made in the workbook, then published.

## Publishing a change

Change the workbook in Excel or NeatOffice and save it (the script reads the results the program saved). Then:

```
python3 tools/publish.py --check     # read the workbook and say what it found, without writing anything
python3 tools/publish.py             # lock it into data/
git add -A && git commit -m "Accounts: <what changed>" && git push
```

On this PC: `PYTHONUTF8=1 uv run --no-project --python <system Python312> --with cryptography --with pillow
--with openpyxl python tools/publish.py`.

`tools/publish.py` writes `data/site.enc.json` (all the figures) and `data/img/<name>.bin` (each picture, locked on
its own so a phone only fetches the pictures it shows). AES-256-GCM with a key from the password (PBKDF2-SHA256);
`assets/app.js` unlocks them in the browser. A picture's file name is an HMAC of the picture under that key, so
unchanged pictures keep their files from one publish to the next. The publish script finds the columns by their
headings, so keep the headings' names when you edit the workbook.

Excel shrinks a photo placed in a cell. To show a product's photo sharp when it is opened big, also keep it as
`docs/photos/<Product ID>.jpg`: the site then uses that file instead of the one in the cell.

Edit the workbook in Excel or NeatOffice (or through Excel's automation), not with a Python library: openpyxl drops
the dropdown lists (product IDs, Yes / No) that Excel stores in its own format.

`tools/password.txt` is git-ignored: the password is the only key. Keep it somewhere safe; without it the data on
the site can't be opened. `python3 tools/publish.py --new-password` makes a new one and locks everything again.

`tools/costs.json` (git-ignored) is the data of the old costing page, before the workbook; it is kept as an archive.
