# Porch Light Library founding-year package

These notes are not part of the public site and are not deployed. The pages and assets live in `public/`.

The $99 checkout is wired to `workers/digital-grandpa-checkout` as `porch-light-founding-year-digital`. The Buy button shows “Opens at midnight Eastern” until 2026-11-30T05:00:00Z, then enables on-site Stripe checkout. The offer is a thank-you for our founding year, offered November 30 through December 31, 2026 (11:59 PM Eastern).

- `FOUNDING_YEAR_CHECKOUT.md` — plan for a $99 offer on `workers/digital-grandpa-checkout`. Do not replace The Work You Still Carry ($297) path.
- `founding-year-delivery.md` — SendGrid delivery template. This change does not send that email.

`public/books-thank-you.html` stays as it is so people who already paid for the $19 bundle can still collect their files.

The publish pack was prepared 2026-11-29. Its copies of the home page and reader policies came from the live Vite build and pointed at hashed `/assets/` files this repository does not serve. Those paths were not copied. The repository’s own stylesheet, mark, and portrait paths were kept, and only the founding-year banner and the `#founding-year` policy addendum were merged in.
