const runButton = document.getElementById("run");
const results = document.getElementById("results");
const details = document.getElementById("details");

function addResult(label, status, detail = "") {
  const li = document.createElement("li");
  li.className = status;
  li.textContent = `${status === "pass" ? "PASS" : status === "fail" ? "FAIL" : "INFO"} — ${label}${detail ? ": " + detail : ""}`;
  results.appendChild(li);
}

runButton.addEventListener("click", async () => {
  runButton.disabled = true;
  results.replaceChildren();
  const ua = navigator.userAgent;
  details.textContent = [
    `URL origin: ${location.origin}`,
    `Secure context: ${isSecureContext}`,
    `User agent: ${ua}`,
    `OPFS API: ${typeof navigator.storage?.getDirectory === "function"}`,
    `Worker API: ${typeof Worker === "function"}`
  ].join("\n");

  try {
    if (!isSecureContext) throw new Error("A secure context (HTTPS or localhost) is required.");
    if (!navigator.storage?.getDirectory) throw new Error("navigator.storage.getDirectory() is unavailable.");
    if (typeof Worker !== "function") throw new Error("Web Workers are unavailable.");

    const estimate = await navigator.storage.estimate();
    addResult("Storage quota estimate", "pass", `${Math.round((estimate.usage || 0) / 1024)} KB used / ${Math.round((estimate.quota || 0) / 1024 / 1024)} MB quota`);

    const worker = new Worker("./opfs-phase0-worker.js");
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Worker timed out after 15 seconds.")), 15000);
      worker.onmessage = event => { clearTimeout(timeout); resolve(event.data); };
      worker.onerror = event => { clearTimeout(timeout); reject(new Error(event.message || "Worker failed.")); };
      worker.postMessage({ type: "run" });
    });
    worker.terminate();

    for (const check of result.checks) addResult(check.label, check.ok ? "pass" : "fail", check.detail);
    if (result.error) addResult("Worker execution", "fail", result.error);
    details.textContent += "\n\nWorker result: " + (result.ok ? "All checks passed" : "One or more checks failed");
    if (result.markerExists) details.textContent += "\nPersistence marker exists. Reload this page and run again to verify it survives a page reload.";
  } catch (error) {
    addResult("Storage preflight", "fail", error.message);
    details.textContent += "\n\n" + error.stack;
  } finally {
    runButton.disabled = false;
  }
});
