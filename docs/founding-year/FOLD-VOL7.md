# Fold Volume 7 into the founding-year package

This note is not deployed. The site change and the delivery change are separate. This pull request is only the site.

## What this pull request does

The Work You Still Carry is Volume 7 of the Porch Light Library, inside the $99 founding-year package: seven books, digital only, $99 through December 31, 2026 at 11:59 PM Eastern, with the music on Spotify and Apple Music December 23. Narrations in that package stay Volumes 1 through 6. Volume 7 has no print edition yet.

The old $297 sales page is archived at `archive/2026-12-06-work-you-still-carry/`. It is not deleted. `/the-work-you-still-carry` and `/the-work-you-still-carry.html` are a static meta-refresh stub to `/volume-7.html` (`noindex,follow`, a canonical link, and a visible fallback link). That is the temporary redirect. A real 301 waits until the domain is proxied on Cloudflare, and it should send those same paths to `/volume-7.html`.

`public/volume-7.html` is the individual listing. As of December 7, 2026 it sells Volume 7 for $49 through its own Stripe checkout; see `VOL7-STANDALONE.md`. (This note describes the fold as first merged, when the page had no checkout.)

Nothing in this pull request edits the Cloudflare worker, D1, Stripe, DNS, or the droplet.

## Separate step: worker and D1

Do this after Bob approves the preview, and before the site reaches `main`, so the package page does not advertise Volume 7 before a library can deliver it. The live worker source is not `workers/digital-grandpa-checkout` in this repo. That copy is stale. Do not deploy from it.

On live D1, re-label the five Volume 7 buyer files from the standalone product to the founding-year product, and turn off the empty narration row so the $99 library does not offer Volume 7 audio:

```sql
UPDATE founding_year_files SET product='founding-year'
 WHERE product='work-you-still-carry'
   AND file_key IN ('pl7-epub','pl7-reader-pdf','pl7-large-print-pdf','pl7-workbook-pdf','pl7-cards-pdf');
UPDATE founding_year_files SET active=0 WHERE file_key='pl7-mp3-zip';
```

The five files are the EPUB, the reader PDF, the large-print PDF, the fillable workbook, and the printable cards. After the update, a founding-year library lists them under “7. The Work You Still Carry.” Rollback is the reverse label on those five keys, and `active=1` on `pl7-mp3-zip` only if that empty slot should show again.

A copy-only worker redeploy should follow so the receipt line, the library guide, and the narration line say seven books and keep narrations on Volumes 1 through 6. It does not change payment code, Stripe prices, or `WORK_YOU_STILL_CARRY_CHECKOUT` (that stays off). Confirm the live worker version before deploying, and keep the previous version id for rollback.

Order: D1 re-label, then a download check of the five files on the owner preview library, then the worker copy if Bob wants the wording updated, then this site change. The worker wording can land before or after the site. The D1 re-label has to land before the site does.

No Stripe price is part of either step. Opening the $49 listing for sale would be a later decision, with its own price, worker branch, and a fresh purchase test.
