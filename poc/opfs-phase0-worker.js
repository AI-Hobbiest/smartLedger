self.onmessage = async event => {
  if (event.data?.type !== "run") return;
  const checks = [];
  const report = (label, ok, detail = "") => checks.push({ label, ok, detail });
  let markerExists = false;

  try {
    if (!navigator.storage?.getDirectory) throw new Error("OPFS directory API unavailable in worker.");

    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle("smart-ledger-poc", { create: true });
    const file = await folder.getFileHandle("phase0-marker.bin", { create: true });
    report("OPFS directory and test file", true, "Dedicated smart-ledger-poc folder opened.");

    const marker = new TextEncoder().encode("smart-ledger-opfs-phase0-v1");
    const handle = await file.createSyncAccessHandle();
    handle.truncate(0);
    const written = handle.write(marker, { at: 0 });
    handle.flush();
    const readBuffer = new Uint8Array(marker.length);
    const read = handle.read(readBuffer, { at: 0 });
    handle.close();

    const roundTrip = written === marker.length && read === marker.length &&
      new TextDecoder().decode(readBuffer) === new TextDecoder().decode(marker);
    report("Worker synchronous read/write/flush", roundTrip, `Wrote ${written} bytes and read ${read} bytes.`);
    if (!roundTrip) throw new Error("OPFS read-back did not match the synthetic marker.");

    const reopened = await file.createSyncAccessHandle();
    const persistedBuffer = new Uint8Array(marker.length);
    const persistedRead = reopened.read(persistedBuffer, { at: 0 });
    reopened.close();
    markerExists = persistedRead === marker.length &&
      new TextDecoder().decode(persistedBuffer) === new TextDecoder().decode(marker);
    report("Close and reopen persistence", markerExists, markerExists ? "Marker survived handle close/reopen." : "Marker mismatch after reopen.");

    try {
      const lockProbe = await file.createSyncAccessHandle();
      lockProbe.close();
      report("Exclusive file handle lifecycle", true, "A fresh exclusive handle opened after the previous handle closed.");
    } catch (error) {
      report("Exclusive file handle lifecycle", false, error.message);
    }
  } catch (error) {
    report("OPFS worker execution", false, error.message);
    self.postMessage({ ok: false, checks, markerExists, error: error.stack || error.message });
    return;
  }

  self.postMessage({ ok: checks.every(item => item.ok), checks, markerExists });
};
