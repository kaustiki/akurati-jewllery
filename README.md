# Akurati costing and guide

A small static website for Akurati Fine Jewellery, served by GitHub Pages.

This folder is all of Akurati in one place. The website is the git repo (kaustiki/akurati-jewllery, public; the
site is https://kaustiki.github.io/akurati-jewllery/). `reference/` holds the brand workspace that used to be the
`vajra` folder (designs, CAD, the Odoo shop and its scripts, custom orders, guides, logo, naming, the image tools;
see `reference/README.md`). It is git-ignored: never committed, never published, never part of the site.

- **Costs and prices**: what each design costs to make and what to sell it for, worked out from the day's gold
  rate. The numbers are encrypted (`data/costs.enc.json`, AES-256-GCM, key from a password with PBKDF2) and only
  open in the browser with the password.
- **Gold and diamond guide**: Picture guide 1, "Gold and diamond words", page for page as in the PDF.
- **Inputs**: the maker's quotes and rate sheets as they were sent, locked with the same password.

No build step: `index.html`, `assets/`, `img/` and `data/` are the site. To look at it locally:
`python3 -m http.server` in this folder, then open http://localhost:8000 (opening the file directly can't load the data).

## Adding a quote

```
python3 tools/publish.py --open     # asks for the password, unlocks the data into tools/costs.json
# edit tools/costs.json: give the design a "quote" (copy Veena's), then:
python3 tools/publish.py            # locks it again into data/costs.enc.json
git add -A && git commit -m "Quote for <design>" && git push
```

## Adding an input (a quote or rate sheet from the maker)

Put the picture in `tools/inputs/` (git-ignored), unlock, add it to `"inputs"` in `tools/costs.json`, lock and push:

```
{"title": "Quote for Veena (ER-081)", "from": "Maker, on WhatsApp", "date": "2026-11-17", "image": "inputs/<file>.jpg"}
```

`tools/publish.py` puts the picture inside the locked data. Without a picture, give `"table": {"head": [...], "rows": [...]}`.

## Recording a purchase (the 14K rate paid)

Until a design's gold is bought, its cost uses today's gold rate from the box at the top. When you buy it, tap
**Change** on its 14K gold line, confirm, type the 14K rate per gram you paid, and **Save**. The cost and profit then
use that rate; the selling price still follows today's rate. **Back to today's rate** undoes it.

A rate typed on the page stays on that device only. To put it in the locked data for every device, add
`"bought"` to that design's `quote` the same way as a quote, then lock and push:

```
"bought": {"date": "2026-11-20", "rate14": 8150, "g": 5.8, "ct": [0.78, 1.5]}
```

`rate14` is the 14K price per gram on the bill. `g` (gold weight) and `ct` (carats, in the order of `stones`) are
only needed when the bill's weights differ from the quote. A rate typed on a device wins over this one there.

## Recording the final bill (the piece is delivered)

When the maker's account for a delivered piece is in, give the design a `"final"` (next to its `quote`) with what
was actually billed. Its card then shows the bill in place of the quote's estimate; only the selling price still
follows today's gold rate. The maker is paid for gold in 99.5 bar gold: net weight (without the diamonds) × the touch
charged (59.5 for 14K) ÷ 99.5, at the rate the bar was bought at.

```
"final": {"date": "2026-12-11", "ref": "SL-100", "gross_g": 4.0, "net_g": 3.8, "touch": 59.5,
          "rate995": 12000, "gold_date": "2026-11-21", "labour_per_g": 1000, "cad": 0,
          "stones": [{"what": "Diamonds", "ct": 1.0, "amount": 9000}],
          "igi": 500, "igi_how": "", "courier": 75, "courier_how": "",
          "extra": [{"what": "Maker's GST", "how": "", "amount": 0}],
          "quoted": 50000, "quoted_date": "2026-11-17", "note": "", "photo": "inputs/<file>.jpg"}
```

`ref` is the maker's delivery code, `extra` holds any later charge (GST, hallmark), `quoted` is the maker's quote
total for comparison, and `photo` (a picture of the finished piece) goes inside the locked data like the CAD.
For 22K work the making is often paid in gold: give `"labour_touch": 8` in place of `labour_per_g`, and
`"karat": "22K"`.

## Customer orders and the shop list

A customer's own order (not one of the designs) goes in `"orders"` in `tools/costs.json`, with `name`, `kind`,
`what`, `design_image`, `design_caption` and a `final` as above. It is shown under "Customer orders", with its cost
but no selling price.

"Not priced yet" shows the designs that are in the Odoo shop now. A design the shop no longer shows has
`"shop": false`: it is kept, folded under "No longer in the shop". Remove the flag to bring it back.

`tools/costs.json` and `tools/password.txt` are git-ignored: nothing in this repo holds cost prices in plain text,
and the password is the only key. Keep it somewhere safe; without it the cost data can't be opened.
