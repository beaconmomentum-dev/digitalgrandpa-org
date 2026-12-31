(() => {
  "use strict";

  const form = document.querySelector("[data-checkout-form]");
  if (!form) return;

  const apiBase = String(form.dataset.checkoutApi || "").replace(/\/$/, "");
  const offer = String(form.dataset.checkoutOffer || "");
  const expectedAmount = Number(form.dataset.checkoutAmount || 29700);
  const foundingYear = offer === "porch-light-founding-year-digital";
  const completeBundle = offer === "porch-light-complete-digital";
  const vol7 = offer === "wysc-vol7-digital";
  // Volumes 1-6 one at a time: offers pl1-digital … pl6-digital.
  const singleMatch = /^pl([1-6])-digital$/.exec(offer);
  const singleVolume = singleMatch ? Number(singleMatch[1]) : null;
  const thankYouPage = singleVolume ? `/volume-${singleVolume}-thank-you.html` : vol7 ? "/volume-7-thank-you.html" : "/founding-year-thank-you.html";
  const hostedOffer = foundingYear || completeBundle || vol7 || Boolean(singleVolume);
  const contactStep = form.querySelector("[data-checkout-contact]");
  const paymentStep = form.querySelector("[data-checkout-payment]");
  const status = form.querySelector("[data-checkout-status]");
  const submit = form.querySelector("[data-checkout-submit]");
  const paymentElement = form.querySelector("[data-payment-element]");
  const nameField = form.querySelector("[name='name']");
  const emailField = form.querySelector("[name='email']");
  const policyField = form.querySelector("[name='policyAccepted']");
  const foundingLine = "Thank you. Your private library page with all seven EPUBs and reader PDFs is on its way to your email now; the narrations for Volumes 1 through 6, in my own voice, are on your library page, and the music links are added on or after December 23.";
  const vol7Line = "Thank you. Your private library page with the five Volume 7 files is on its way to your email now.";
  const singleLine = `Thank you. Your private library page with the Volume ${singleVolume} EPUB, reader PDF and narration is on its way to your email now.`;
  const completeBundleLine = "Thank you. Your private library page with all seven EPUBs, protected reader PDFs, the Volume 7 companions, and MP3 narrations for Volumes 1 through 6 in Bob’s own voice, is on its way to your email now.";
  const deliveryLine = singleVolume ? singleLine : vol7 ? vol7Line : completeBundle ? completeBundleLine : foundingLine;
  const priceText = `$${(expectedAmount / 100).toFixed(2)}`;

  const state = { stripe: null, elements: null, initialized: false };

  function setStatus(message, type = "info") {
    status.textContent = message;
    status.dataset.state = type;
  }

  function setBusy(isBusy) {
    submit.disabled = isBusy;
    submit.setAttribute("aria-busy", String(isBusy));
  }

  if (new URLSearchParams(window.location.search).get("purchase") === "processing") {
    submit.disabled = true;
    submit.setAttribute("aria-disabled", "true");
    setStatus(hostedOffer
      ? `Your payment is being verified securely. ${deliveryLine} Payment is processed by Stripe. Beacon Momentum does not hold your payment.`
      : "Your payment is being verified securely. Reader access is granted only after Stripe’s signed confirmation. Please check the delivery email shortly; if it does not arrive, use Reader access help.");
    return;
  }

  function checkoutAttemptId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
      const value = (window.crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> (character === "x" ? 0 : 1);
      return (character === "x" ? value : (value & 3) | 8).toString(16);
    });
  }

  async function request(path, options = {}) {
    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      headers: { "content-type": "application/json", ...(options.headers || {}) },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "checkout_request_failed");
    return body;
  }

  async function startPayment() {
    if (!apiBase) throw new Error("checkout_configuration_missing");
    if (!window.Stripe) throw new Error("stripe_library_unavailable");

    const configPath = offer ? `/api/checkout/config?offer=${encodeURIComponent(offer)}` : "/api/checkout/config";
    const config = await request(configPath, { method: "GET" });
    if (!config.ready || config.mode !== "live" || !config.publishableKey) throw new Error("checkout_not_ready");
    if (config.amount !== expectedAmount || config.currency !== "usd") throw new Error("checkout_amount_mismatch");
    if (foundingYear && config.windowOpen === false) throw new Error("offer_window_closed");
    if ((vol7 || singleVolume) && config.windowOpen === false) throw new Error("offer_closed");

    const paymentBody = {
      name: nameField.value.trim(),
      email: emailField.value.trim(),
      policyAccepted: policyField.checked,
      checkoutAttemptId: checkoutAttemptId(),
    };
    if (offer) paymentBody.offer = offer;
    const payment = await request("/api/checkout/payment-intent", {
      method: "POST",
      body: JSON.stringify(paymentBody),
    });
    if (payment.amount !== expectedAmount || payment.currency !== "usd" || !payment.clientSecret) throw new Error("payment_setup_failed");

    state.stripe = window.Stripe(config.publishableKey);
    state.elements = state.stripe.elements({
      clientSecret: payment.clientSecret,
      appearance: {
        theme: "stripe",
        variables: { colorPrimary: "#82501a", colorText: "#172b4d", borderRadius: "4px", fontFamily: "Manrope, Arial, sans-serif" },
      },
    });
    const element = state.elements.create("payment", { layout: "tabs" });
    element.mount(paymentElement);
    state.initialized = true;

    contactStep.hidden = true;
    paymentStep.hidden = false;
    submit.textContent = singleVolume ? `Complete secure ${priceText} purchase` : vol7 ? "Complete secure $29.95 purchase" : completeBundle ? `Complete secure ${priceText} purchase` : foundingYear ? "Complete secure $99 purchase" : "Complete secure $297 purchase";
    setStatus(hostedOffer
      ? "Payment details are handled securely by Stripe. Digital Grandpa does not receive or store card numbers. Beacon Momentum does not hold your payment."
      : "Payment details are handled securely by Stripe. Digital Grandpa does not receive or store card numbers.");
  }

  async function confirmPayment() {
    const returnUrl = hostedOffer
      ? `${window.location.origin}${thankYouPage}`
      : `${window.location.origin}${window.location.pathname}?purchase=processing`;
    const { error, paymentIntent } = await state.stripe.confirmPayment({
      elements: state.elements,
      confirmParams: { return_url: returnUrl },
      redirect: "if_required",
    });

    if (error) {
      setStatus(error.message || "Stripe could not complete the payment. No access has been granted.", "error");
      return;
    }

    if (hostedOffer && paymentIntent?.id && (paymentIntent.status === "succeeded" || paymentIntent.status === "processing")) {
      const next = new URL(thankYouPage, window.location.origin);
      next.searchParams.set("payment_intent", paymentIntent.id);
      next.searchParams.set("payment_intent_client_secret", paymentIntent.client_secret || "");
      window.location.assign(next.toString());
      return;
    }

    if (paymentIntent?.status === "succeeded") {
      paymentStep.hidden = true;
      setStatus(hostedOffer
        ? `${deliveryLine} Payment was processed by Stripe. Beacon Momentum does not hold your payment.`
        : "Payment received. Secure reader access is now being verified. Please check the delivery email shortly; if it does not arrive, use Reader access help.", "success");
      return;
    }

    setStatus(hostedOffer
      ? `Your payment is processing. ${deliveryLine} Payment is processed by Stripe. Beacon Momentum does not hold your payment.`
      : "Your payment is processing. Secure reader access is granted only after Stripe’s verified server confirmation.", "info");
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    setBusy(true);
    setStatus("");
    try {
      if (!state.initialized) await startPayment();
      else await confirmPayment();
    } catch (error) {
      const code = error instanceof Error ? error.message : "checkout_unavailable";
      const message = {
        checkout_not_ready: "Secure checkout is not ready yet. No payment has been taken. Please try again shortly or use Reader access help.",
        checkout_amount_mismatch: "Checkout configuration could not be verified. No payment has been taken.",
        already_included: singleVolume
          ? `Volume ${singleVolume} is already in your library, from the founding-year package or an earlier purchase, so no payment has been taken. Use the library link in your email, or write to support@beaconmomentum.com.`
          : "Volume 7 is already in your founding-year library, so no payment has been taken. Use the library link in your email, or write to support@beaconmomentum.com.",
        offer_closed: `Volume ${singleVolume || 7} is not available for purchase right now. No payment has been taken.`,
        offer_window_closed: "This checkout is no longer available. No payment has been taken. The seven-book digital bundle is available now for $99, 46% off cover price, at digitalgrandpa.org/books.html#digital-bundle.",
        stripe_library_unavailable: "Stripe’s secure payment form did not load. Please check your connection and try again.",
        invalid_checkout_request: "Please complete the required name, email, and policy acknowledgement before continuing.",
      }[code] || "Secure checkout could not be started. No payment has been taken. Please try again or use Reader access help.";
      setStatus(message, "error");
    } finally {
      setBusy(false);
    }
  });
})();
