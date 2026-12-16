(function () {
  var form = document.querySelector("[data-ep-form]");
  if (!form) return;

  var statusEl = document.querySelector("[data-ep-status]");
  var submitButton = form.querySelector("[type=submit]");
  var captureUrl = form.getAttribute("data-capture-url");
  var configUrl = form.getAttribute("data-downloads-config") || "/the-light-kept-traveling-downloads.json";
  var loadedConfig = null;

  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
    captureUrl = "/api/trpc/capture.submit?batch=1";
  }

  function setStatus(message, state) {
    if (!statusEl) return;
    statusEl.textContent = message || "";
    if (state) statusEl.setAttribute("data-state", state);
    else statusEl.removeAttribute("data-state");
  }

  function worksFrom(config) {
    if (Array.isArray(config.works)) return config.works;
    return Array.isArray(config.songs) ? config.songs : [];
  }

  function isPlaceholder(config) {
    return String(config.baseUrl || "").indexOf("PLACEHOLDER") !== -1;
  }

  function fileHref(baseUrl, fileName) {
    if (/^https:\/\//i.test(fileName)) return fileName;
    return String(baseUrl || "").replace(/\/$/, "") + "/" + fileName;
  }

  function paintSlot(slot, work, config, unlocked) {
    slot.replaceChildren();
    var placeholder = isPlaceholder(config);
    var files = [
      ["mp3", "MP3"],
      ["mp4", "MP4"],
    ].filter(function (format) { return work[format[0]]; });

    if (placeholder) {
      var waiting = document.createElement("p");
      waiting.className = "download-note";
      waiting.textContent = "The MP3 and MP4 are not on the server yet, so there is no download.";
      slot.appendChild(waiting);
      if (files.length) {
        var names = document.createElement("p");
        names.className = "download-note";
        names.textContent = "File names ready for upload: " + files.map(function (format) { return work[format[0]]; }).join(", ") + ".";
        slot.appendChild(names);
      }
      return;
    }

    if (!unlocked) {
      var locked = document.createElement("p");
      locked.className = "download-note";
      locked.textContent = "Leave your email on this page to download the MP3 and the MP4. Hearing the video does not require it.";
      slot.appendChild(locked);
      return;
    }

    var list = document.createElement("div");
    list.className = "download-list";
    files.forEach(function (format) {
      var name = work[format[0]];
      var link = document.createElement("a");
      link.className = "button button--quiet";
      link.href = fileHref(config.baseUrl, name);
      link.setAttribute("download", name.split("/").pop());
      link.appendChild(document.createTextNode(format[1] + " "));
      var note = document.createElement("span");
      note.textContent = config.license || "free for personal use";
      link.appendChild(note);
      list.appendChild(link);
    });
    slot.appendChild(list);
  }

  function paint(config, unlocked) {
    worksFrom(config).forEach(function (work) {
      var slot = document.querySelector('[data-download-slot="' + work.slug + '"]');
      if (slot) paintSlot(slot, work, config, unlocked);
    });
  }

  fetch(configUrl, { cache: "no-store" })
    .then(function (response) {
      if (!response.ok) throw new Error("config failed");
      return response.json();
    })
    .then(function (config) {
      loadedConfig = config;
      paint(config, false);
      if (isPlaceholder(config)) {
        setStatus("You can hear every video on this page. The MP3 and MP4 files are not on the server yet.", "info");
      }
    })
    .catch(function () {
      setStatus("The download list could not be loaded. The videos on this page still play.", "error");
    });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var data = new FormData(form);
    var email = String(data.get("email") || "").trim();
    var firstName = String(data.get("firstName") || "").trim();
    var website = String(data.get("website") || "").trim();
    var updates = form.querySelector("[name=updatesConsent]");
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus("Please enter an email address.", "error");
      return;
    }

    var payload = {
      event: "light_kept_traveling_download",
      email: email,
      updatesConsent: Boolean(updates && updates.checked),
      consentVersion: "light-kept-traveling-download-v1",
    };
    if (firstName) payload.firstName = firstName;
    if (website) payload.website = website;

    submitButton.disabled = true;
    setStatus("Recording your request…", "");

    fetch(captureUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ "0": { json: payload } }),
    })
      .then(function (response) {
        return response.json().catch(function () { return null; }).then(function (body) {
          var row = Array.isArray(body) ? body[0] : body;
          if (!response.ok || (row && row.error)) throw new Error("capture failed");
          if (!loadedConfig) throw new Error("config failed");
          return loadedConfig;
        });
      })
      .then(function (config) {
        paint(config, true);
        form.hidden = true;
        if (isPlaceholder(config)) {
          setStatus("Thank you. I have your email. The MP3 and MP4 files are not on the server yet, so there is nothing to download.", "info");
        } else {
          setStatus("Thank you. The MP3 and MP4 links are with each piece. They are free for personal use.", "success");
        }
        var firstSlot = document.querySelector("[data-download-slot]");
        if (firstSlot) firstSlot.focus();
      })
      .catch(function () {
        submitButton.disabled = false;
        setStatus("We could not record that request. Please try again in a few minutes, or write to support@beaconmomentum.com.", "error");
      });
  });
})();
