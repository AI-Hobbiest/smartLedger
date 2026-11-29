(function () {
  "use strict";
  const SESSION_KEY = "smartledger.trip.spoC.unlocked";
  const USERNAME = "Sundar";
  const SALT = "smartledger-trip-spoc-v1";
  const PASSWORD_HASH = "acbaf3fcdec9c379d856d430d73ac748ffaf1d55a69f744408abe161e2a8a6eb";
  const overlay = document.getElementById("spocLogin");
  const app = document.querySelector(".app-shell");
  const form = document.getElementById("spocLoginForm");
  const error = document.getElementById("spocLoginError");
  if (!overlay || !app || !form) return;
  function unlock() {
    overlay.hidden = true;
    app.hidden = false;
  }
  if (sessionStorage.getItem(SESSION_KEY) === "1") unlock();
  else app.hidden = true;
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    error.textContent = "";
    const username = document.getElementById("spocUsername").value.trim();
    const password = document.getElementById("spocPassword").value;
    if (username.toLowerCase() !== USERNAME.toLowerCase()) {
      error.textContent = "Username or password is incorrect.";
      return;
    }
    try {
      const bytes = new TextEncoder().encode(SALT + USERNAME + ":" + password);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, "0")).join("");
      if (actual !== PASSWORD_HASH) {
        error.textContent = "Username or password is incorrect.";
        return;
      }
      sessionStorage.setItem(SESSION_KEY, "1");
      document.getElementById("spocPassword").value = "";
      unlock();
    } catch (_) {
      error.textContent = "This browser could not verify the login. Please open the site in Safari.";
    }
  });
})();