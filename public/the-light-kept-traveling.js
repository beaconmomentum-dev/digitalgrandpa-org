(function () {
  var form = document.querySelector("[data-ep-form]");
  if (!form) return;

  var statusEl = document.querySelector("[data-ep-status]");
  var resultEl = document.querySelector("[data-ep-downloads]");
  var submitButton = form.querySelector("[type=submit]");
  var captureUrl = form.getAttribute("data-capture-url");
  var configUrl = form.getAttribute("data-downloads-config") || "the-light-kept-traveling-downloads.json";

  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
    captureUrl = "/api/trpc/capture.submit?batch=1";
  }

  function setStatus(message, state) {
    if (!statusEl) return;
    statusEl.textContent = message || "";
    if (state) statusEl.setAttribute("data-state", state);
    else statusEl.removeAttribute("data-state");
  }

  function fileHref(baseUrl, fileName) {
    if (/^https:\/\//i.test(fileName)) return fileName;
    return String(baseUrl || "").replace(/\/$/, "") + "/" + fileName;
  }

  function addLink(parent, href, fileName, label, license) {
    var link = document.createElement("a");
    link.className = "button button--quiet";
    link.href = href;
    link.setAttribute("download", fileName.split("/").pop());
    link.appendChild(document.createTextNode(label + " "));
    var note = document.createElement("span");
    note.textContent = license;
    link.appendChild(note);
    parent.appendChild(link);
  }

  function renderDownloads(config) {
    var songs = Array.isArray(config.songs) ? config.songs : [];
    var placeholder = String(config.baseUrl || "").indexOf("PLACEHOLDER") !== -1;
    var license = config.license || "free for personal use";

    resultEl.replaceChildren();

    var heading = document.createElement("h2");
    heading.textContent = "Your files";
    resultEl.appendChild(heading);

    var thanks = document.createElement("p");
    thanks.textContent = "Thank you. These files are " + license + ". Save a copy on your device.";
    resultEl.appendChild(thanks);

    if (placeholder) {
      var notice = document.createElement("p");
      notice.className = "notice";
      notice.textContent = "These addresses are placeholders. The audio and video files are not on the server yet. After they are uploaded, the same links are the ones to use.";
      resultEl.appendChild(notice);
    }

    songs.forEach(function (song) {
      var article = document.createElement("article");
      article.className = "download-song";
      var title = document.createElement("h3");
      title.textContent = song.number + ". " + song.title;
      article.appendChild(title);
      var list = document.createElement("div");
      list.className = "download-list";
      [
        ["mp3", "MP3"],
        ["wav", "WAV"],
        ["mp4", "MP4 video"],
      ].forEach(function (format) {
        var name = song[format[0]];
        if (!name) return;
        addLink(list, fileHref(config.baseUrl, name), name, format[1], license);
      });
      article.appendChild(list);
      resultEl.appendChild(article);
    });

    resultEl.hidden = false;
    form.hidden = true;
    resultEl.focus();
  }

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
        return response.json().catch(function () {
          return null;
        }).then(function (body) {
          var row = Array.isArray(body) ? body[0] : body;
          if (!response.ok || (row && row.error)) {
            throw new Error("capture failed");
          }
          return fetch(configUrl, { cache: "no-store" }).then(function (configResponse) {
            if (!configResponse.ok) throw new Error("config failed");
            return configResponse.json();
          });
        });
      })
      .then(renderDownloads)
      .catch(function () {
        submitButton.disabled = false;
        setStatus("We could not record that request. Please try again in a few minutes, or write to support@beaconmomentum.com.", "error");
      });
  });
})();
