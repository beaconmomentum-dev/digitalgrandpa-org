# Volumes 1-6 sold one at a time (digital only)

Bob approved Dec 7 2026, 10:02 PM ET. Live worker version b8c5c884 (deployment 2e5ad7e3) has the offers.

| Volume | Offer | Amount | SKU | Stripe product | Stripe price | Purchase tag |
|---|---|---|---|---|---|---|
| 1 Storm Navigator's Guide | pl1-digital | 2995 | PL1-DIGITAL | prod_VlmIAVIT39eCRr | price_1UkEjlE69P40ey9ppIgj7VaH | porch-light-vol1-purchase |
| 2 Turn the Page | pl2-digital | 2495 | PL2-DIGITAL | prod_VlmI1so7QVPWXD | price_1UkEjrE69P40ey9pM4nooXf4 | porch-light-vol2-purchase |
| 3 It's the Little Things | pl3-digital | 2495 | PL3-DIGITAL | prod_VlmI6ATSqP8a3S | price_1UkEjuE69P40ey9p6jJfIHrv | porch-light-vol3-purchase |
| 4 Decisive Action | pl4-digital | 2495 | PL4-DIGITAL | prod_VlmI4IokqzZC3e | price_1UkEjyE69P40ey9pDNgLWRWa | porch-light-vol4-purchase |
| 5 Digital Focus | pl5-digital | 2495 | PL5-DIGITAL | prod_VlmIMwAYWUrepH | price_1UkEk1E69P40ey9pDM7FYP1j | porch-light-vol5-purchase |
| 6 Circle of Influence | pl6-digital | 2495 | PL6-DIGITAL | prod_VlmIu4xlaENTDG | price_1UkEk4E69P40ey9pWaHAvZIx | porch-light-vol6-purchase |

- Checkout: on-page Stripe Payment Element (`owned-checkout.js`), never a Stripe-hosted page. The server sets the amount.
- Fulfilment: only the signed `payment_intent.succeeded` webhook. Entitlement product `pl<N>-single`; library files are the D1 mirror rows `pl<N>s-epub`, `pl<N>s-reader-pdf`, `pl<N>s-mp3-zip` (migration 0010), pointing at the same droplet files as the founding-year rows.
- Declines: `payment_intent.payment_failed` saves the contact tagged `failed-authorization`, never a purchase tag. One contact per email.
- 409 `already_included`: founding-year buyers, and buyers who already own that volume.
- Thank-you pages: `public/volume-<N>-thank-you.html` (same library-link lookup as Volume 7).
- Kill switch: worker var `SINGLE_VOLUMES_CHECKOUT=off` closes all six.
- Recorded, not built: after Dec 31, 2026 an all-seven digital bundle. Superseded Dec 30, 2026: the bundle is a standing $99, 46% off cover price.
