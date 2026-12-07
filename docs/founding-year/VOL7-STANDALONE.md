# Volume 7 as a $49 digital purchase (Bob approved Dec 7, 2026, 1:09 PM ET)

`public/volume-7.html` sells *The Work You Still Carry* (Volume 7) for $49, one time, digital only, through Digital Grandpa's own on-page Stripe checkout (Stripe Payment Element; never a Stripe-hosted page). Delivery is the same private library page the $99 package uses.

## How it is wired

- Offer id `wysc-vol7-digital`, SKU `PL7-WYSC-DIGITAL`. Stripe product `prod_Vldg6QI3TGsHvC`, price `price_1Uk6OwE69P40ey9petA2T1jI` ($49 USD, one time, live). The worker creates the PaymentIntent itself with the server amount (4900); the product and price ids ride along in the PaymentIntent metadata.
- Worker `digital-grandpa-checkout-live`: config, payment-intent and webhook branches for the offer; success delivers the library, failure saves the contact tagged `failed-authorization`; a success saves one contact per email in `founding_year_contacts` tagged `porch-light-vol7-purchase`. A founding-year buyer is refused at checkout (`already_included`) because Vol 7 is already in their library.
- D1 `0009_vol7_standalone_files.sql` adds five mirror file rows (`pl7s-*`, product `work-you-still-carry`) that point at the same droplet files as the folded `pl7-*` rows. A library that holds both products lists Vol 7 once. The ten-chapter audio slot stays inactive.
- Kill switch: set the worker var `VOL7_CHECKOUT` to `off` and the offer closes. The old $297 route (`WORK_YOU_STILL_CARRY_CHECKOUT=off`) is unchanged and stays off.
- Thank-you page: `public/volume-7-thank-you.html` (uses the existing library-link lookup).

## Print decisions (recorded, nothing on sale; print is not offered yet)

- Volume 7 interior: premium color (about $9.06 KDP print cost at 124 pages); $27.95 list still clears KDP minimums.
- Print sets when print is offered: Volumes 1-6 at $165, and a seven-book set at $189.

## Rollback

Worker: `ops/rollback-worker-to-73d96d60.STAGED.js` (kept with the sandbox, not in this repo). D1: `0009_vol7_standalone_files.ROLLBACK.sql`. Site: revert this change.
