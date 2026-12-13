(function () {
  var form = document.querySelector("[data-support-form]");
  if (!form) return;

  var statusEl = form.querySelector("[data-support-status]");
  var paymentBox = form.querySelector("[data-support-payment]");
  var submitButton = form.querySelector("[type=submit]");
  var custom = form.querySelector("[name=customAmount]");
  var emailField = form.querySelector("[name=email]");
  var nameField = form.querySelector("[name=name]");
  var choices = form.querySelectorAll("[data-amount]");
  var done = document.querySelector("[data-support-done]");
  var state = { stripe: null, elements: null, initialized: false, confirming: false, amountCents: null };

  function apiBase() {
    if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return "";
    return String(form.getAttribute("data-checkout-api") || "").replace(/\/$/, "");
  }

  function setStatus(message, type) {
    statusEl.textContent = message || "";
    if (type) statusEl.setAttribute("data-state", type);
    else statusEl.removeAttribute("data-state");
  }

  function dollarsToCents(raw) {
    var text = String(raw || "").trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    var parts = text.split(".");
    return Number(parts[0]) * 100 + Number((parts[1] || "").padEnd(2, "0"));
  }

  function selectedAmount() {
    if (custom.value.trim()) return dollarsToCents(custom.value);
    var pressed = form.querySelector("[data-amount][aria-pressed=true]");
    return pressed ? Number(pressed.getAttribute("data-amount")) : null;
  }

  function money(cents) {
    var dollars = (cents / 100).toFixed(2);
    return "$" + dollars.replace(/\.00$/, "");
  }

  function checkoutAttemptId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (character) {
      var value = (window.crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> (character === "x" ? 0 : 1);
      return (character === "x" ? value : (value & 3) | 8).toString(16);
    });
  }

  function request(path, options) {
    return fetch(apiBase() + path, {
      method: (options && options.method) || "GET",
      headers: { "content-type": "application/json" },
      body: options && options.body,
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (body) {
        if (!response.ok) throw new Error(body.error || "checkout_request_failed");
        return body;
      });
    });
  }

  function messageFor(code) {
    return {
      invalid_amount: "Choose an amount from $1 to $500.",
      invalid_checkout_request: "Add an email for the receipt. No payment has been taken.",
      checkout_not_ready: "Secure checkout is not ready yet. No payment has been taken.",
      unknown_offer: "Secure checkout is not ready yet. No payment has been taken.",
      payment_setup_failed: "Stripe could not start this payment. No payment has been taken.",
      stripe_library_unavailable: "Stripe’s secure payment form did not load. No payment has been taken.",
      checkout_amount_mismatch: "The amount could not be verified. No payment has been taken.",
    }[code] || "Secure checkout could not be started. No payment has been taken.";
  }

  choices.forEach(function (button) {
    button.addEventListener("click", function () {
      choices.forEach(function (other) { other.setAttribute("aria-pressed", "false"); });
      button.setAttribute("aria-pressed", "true");
      custom.value = "";
      setStatus("");
    });
  });

  custom.addEventListener("input", function () {
    if (!custom.value.trim()) return;
    choices.forEach(function (other) { other.setAttribute("aria-pressed", "false"); });
  });

  emailField.addEventListener("focus", function () {
    if (emailField.value.trim()) return;
    var downloadEmail = document.querySelector("#ep-email");
    if (downloadEmail && downloadEmail.value.trim()) emailField.value = downloadEmail.value.trim();
  });

  function showConfirmed(amount) {
    form.hidden = true;
    done.hidden = false;
    done.querySelector("[data-support-amount]").textContent = money(amount);
    done.focus();
  }

  function pollStatus(paymentIntentId, clientSecret) {
    var tries = 0;
    state.confirming = true;
    submitButton.disabled = true;
    function tick() {
      request("/api/checkout/support-status?payment_intent=" + encodeURIComponent(paymentIntentId) + "&client_secret=" + encodeURIComponent(clientSecret))
        .then(function (body) {
          if (body.ready) {
            showConfirmed(body.amount);
            return;
          }
          setStatus("Stripe is confirming this support payment. The files are already yours either way.", "info");
          if (tries < 8) {
            tries += 1;
            window.setTimeout(tick, 2000);
          }
        })
        .catch(function () {
          setStatus("Stripe is still confirming this support payment. If this note stays, write to support@beaconmomentum.com. The files are already yours either way.", "info");
        });
    }
    tick();
  }

  var params = new URLSearchParams(window.location.search);
  var returnedIntent = params.get("payment_intent");
  var returnedSecret = params.get("payment_intent_client_secret");
  if (returnedIntent && returnedSecret) {
    document.querySelector("#support").scrollIntoView();
    pollStatus(returnedIntent, returnedSecret);
  }

  function startPayment(amountCents) {
    var email = emailField.value.trim();
    var name = nameField.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("invalid_checkout_request");
    return request("/api/checkout/config?offer=light-kept-traveling-support").then(function (config) {
      var key = config.publishableKey || "";
      var testKey = config.mode === "test" && key.indexOf("pk_test_") === 0;
      var liveKey = config.mode === "live" && key.indexOf("pk_live_") === 0;
      if (!config.ready || (!testKey && !liveKey)) throw new Error("checkout_not_ready");
      if (config.currency !== "usd" || config.taxDeductible !== false) throw new Error("checkout_amount_mismatch");
      if (amountCents < config.amountMin || amountCents > config.amountMax) throw new Error("invalid_amount");
      var payload = {
        offer: "light-kept-traveling-support",
        email: email,
        amountCents: amountCents,
        checkoutAttemptId: checkoutAttemptId(),
      };
      if (name) payload.name = name;
      return request("/api/checkout/payment-intent", { method: "POST", body: JSON.stringify(payload) }).then(function (payment) {
        if (payment.amount !== amountCents || payment.currency !== "usd" || !payment.clientSecret) throw new Error("payment_setup_failed");
        if (!window.Stripe) throw new Error("stripe_library_unavailable");
        state.stripe = window.Stripe(key);
        state.elements = state.stripe.elements({
          clientSecret: payment.clientSecret,
          appearance: {
            theme: "stripe",
            variables: { colorPrimary: "#82501a", colorText: "#172b4d", borderRadius: "4px", fontFamily: "Manrope, Arial, sans-serif" },
          },
        });
        paymentBox.hidden = false;
        state.elements.create("payment", { layout: "tabs" }).mount(paymentBox);
        state.initialized = true;
        state.amountCents = amountCents;
        submitButton.textContent = "Pay " + money(amountCents) + " to support the music";
        setStatus("Payment details stay on this page and go to Stripe. Digital Grandpa does not receive or store card numbers. Beacon Momentum does not hold your payment.");
      });
    });
  }

  function confirmPayment() {
    var returnUrl = window.location.origin + window.location.pathname + "?from=support";
    return state.stripe.confirmPayment({
      elements: state.elements,
      confirmParams: { return_url: returnUrl },
      redirect: "if_required",
    }).then(function (result) {
      if (result.error) {
        setStatus(result.error.message || "Stripe could not complete the payment. No support payment has been confirmed.", "error");
        return;
      }
      var paymentIntent = result.paymentIntent;
      if (paymentIntent && (paymentIntent.status === "succeeded" || paymentIntent.status === "processing")) {
        pollStatus(paymentIntent.id, paymentIntent.client_secret);
        return;
      }
      setStatus("Stripe is confirming this support payment. The files are already yours either way.", "info");
    });
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var amountCents = state.initialized ? state.amountCents : selectedAmount();
    if (!state.initialized && (amountCents === null || amountCents < 100)) {
      setStatus("Choose an amount from $1 to $500. No payment has been taken.", "error");
      return;
    }
    submitButton.disabled = true;
    var pending = state.initialized ? confirmPayment() : startPayment(amountCents);
    Promise.resolve(pending).catch(function (error) {
      setStatus(messageFor(error instanceof Error ? error.message : ""), "error");
    }).then(function () {
      if (!state.confirming && done.hidden) submitButton.disabled = false;
    });
  });
})();
