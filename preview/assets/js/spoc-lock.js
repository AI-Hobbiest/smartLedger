(function () {
  "use strict";
  const SESSION_KEY = "smartledger.personalLogin.unlocked";
  const LOGIN_EMAIL = "jayaprakashganathe@gmail.com";
  const SALT_B64 = "TlAjusafZKY/0HKcnEhcZA==";
  const PASSWORD_HASH_B64 = "1RrTSdOJAy9f9C6jWQAiUaEBK5esh1Z3xcC5uJJMqu8=";
  const ITERATIONS = 600000;
  const overlay = document.getElementById("spocLogin");
  const app = document.querySelector(".app-shell");
  const form = document.getElementById("spocLoginForm");
  const error = document.getElementById("spocLoginError");
  if (!overlay || !app || !form) return;
  function bytesFromBase64(value) {
    const binary = atob(value);
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  }
  function unlock() {
    overlay.hidden = true;
    app.hidden = false;
  }
  if (sessionStorage.getItem(SESSION_KEY) === "1") unlock();
  else app.hidden = true;
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    error.textContent = "";
    const email = document.getElementById("spocUsername").value.trim().toLowerCase();
    const password = document.getElementById("spocPassword").value;
    if (email !== LOGIN_EMAIL) {
      error.textContent = "Email or password is incorrect.";
      return;
    }
    try {
      const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
      const derived = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt: bytesFromBase64(SALT_B64), iterations: ITERATIONS, hash: "SHA-256" },
        material,
        256
      );
      const actual = btoa(String.fromCharCode(...new Uint8Array(derived)));
      if (actual !== PASSWORD_HASH_B64) {
        error.textContent = "Email or password is incorrect.";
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