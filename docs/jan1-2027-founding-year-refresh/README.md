# Jan 1, 2027 founding-year refresh (unapplied)

Do **not** apply this before January 1, 2027, 12:00 AM Eastern.

The live Digital Grandpa founding-year offer stays in place through December 31, 2026, 11:59 PM Eastern. This folder holds the prepared replacement only.

## Live offer verified December 25, 2026

Checked on https://digitalgrandpa.org/founding-year.html and https://digitalgrandpa.org/llms.txt:

- Price: **$99 USD**, one time, digital only
- Window: November 30 through December 31, 2026 (11:59 PM Eastern)
- Copy: “Then it closes, and the regular prices remain.”
- JSON-LD: `price` `99`, `priceValidUntil` `2026-12-31`, `availability` InStock
- Individual digital prices that remain after the package closes: Volume 1 $29.95, Volumes 2–6 $24.95 each, Volume 7 $29.95

The checkout worker already refuses founding-year payments after `2026-12-31T23:59:59` America/New_York. The public pages, JSON-LD, and llms.txt still need this refresh so they stop offering the $99 package.

## What to apply on January 1

From the repository root, after this SEO pull request is on `main`:

```bash
git apply docs/jan1-2027-founding-year-refresh/founding-year-offer-ends.patch
```

Then review page copy, JSON-LD, and `public/static/llms.txt` before publishing.

The patch:

- Closes the $99 founding-year package in page copy
- Marks the founding-year Offer discontinued in JSON-LD while keeping the historical $99 price and `priceValidUntil` 2026-12-31
- Removes founding-year checkout from the sales page
- Points readers to the individual book pages at the regular digital prices
- Updates llms.txt so AI crawlers do not keep quoting the closed $99 offer

It does not change individual book prices, print prices, or the checkout worker window.
