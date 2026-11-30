# digital-grandpa-checkout — founding-year $99 offer (to implement, not deployed)

Extend `workers/digital-grandpa-checkout` in beaconmomentum-dev/digitalgrandpa-org. Do not replace the existing $297 Work You Still Carry path. Do not use HighLevel/GHL for this offer. Do not use a Stripe-hosted Checkout page or Payment Link.

## Offer rules

- Offering key: `porch-light-founding-year-digital`
- Amount: 9900 USD, fixed on the worker (never trust the browser)
- Window: 2026-11-30 00:00 America/New_York through 2026-12-31 23:59:59 America/New_York. Reject new PaymentIntents outside that window (`offer_window_closed`). Set `FOUNDING_YEAR_WINDOW_OVERRIDE=allow` only on the test worker to exercise checkout outside the window. The public button shows “Opens at midnight Eastern” until 2026-11-30T05:00:00Z, then enables itself.
- Payment Element on digitalgrandpa.org, same as owned-checkout.js, with `data-checkout-api` pointed at this worker and amount checks for 9900 (not 29700) on this page.
- One contact per email in `founding_year_contacts`, tagged `porch-light-founding-year-purchase` after a verified success. If authorization fails, still save/update that contact and tag `failed-authorization` (never the purchase tag). No files go out on a failed payment.
- Entitlement only after signed `payment_intent.succeeded` webhook.
- Delivery: SendGrid transactional email with signed download links (see `docs/founding-year/founding-year-delivery.md`). Links only for files that actually exist: EPUBs and 6×9 protected reader PDFs when the finished editions are ready, narrations when they have been recorded. The PDF has no separate price. Music links on/after December 23 for Spotify and Apple Music.
- After Dec 31, 2026 23:59 ET, `/api/checkout/payment-intent` returns an offer-closed error.

## Test first, then live

1. Use `digital-grandpa-checkout-test` (`wrangler.toml`, CHECKOUT_MODE=test). Create a Stripe **test-mode** product and price at $99. Store test secrets only via `wrangler secret put` (STRIPE test keys, webhook secret, SENDGRID_API_KEY, from-address). Never commit secrets.
2. End-to-end test: create PaymentIntent, pay with a Stripe test card, fail a card (`4000000000000002`), confirm D1 has the contact/email on the failed attempt with failed tag, succeed a payment, confirm SendGrid test to a Bob-owned mailbox, replay webhook (no second entitlement).
3. Only then create the live product/price, set live secrets on `digital-grandpa-checkout-live`, and open the public Buy button when finished files exist.

## Retire $19 onsite path (do not delete)

- Live product already found: `prod_VhgI98gHIZHf7x` (Digital Grandpa Books: All Six PDF bundle), price `price_1UgGvtE69P40ey9pM6qQMjMp` ($19, still active as of 2026-11-29). Deactivate the price and product; do not delete. Existing paid downloads via `books-thank-you.html` / `/api/download/dg-bundle` should keep working.
- Payment Link `plink_1UgGvvE69P40ey9pOLepkhKp` is already `active: false` (url was https://buy.stripe.com/00w5kD7Eo1Ye4a545m2400y). Leave it inactive; do not delete.
- On beacon-guides-store, stop creating new PaymentIntents for `data-offer="dg-all-six"` / `/api/stripe/onsite`. Keep the fulfillment routes for already-paid sessions. Archive the code; do not delete it.

## Secrets required (names only)

- STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET (test, then live)
- SENDGRID_API_KEY, SENDGRID_FROM (verified sender)
- DG_CHECKOUT_DB (existing D1). Extend schema if a tag/offer column is needed; keep checkout_attempts rows for failed auths.
