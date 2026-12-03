// Work that runs after the answer is sent (sending queued emails, for example).
// On your computer the server keeps running, so setImmediate is enough. On Vercel a function
// may be paused once it has answered, so the work is handed to waitUntil, which keeps the
// function alive until the work is finished.
import config from "../config.js";

let waitUntil = null;
if (config.onVercel) {
  try {
    ({ waitUntil } = await import("@vercel/functions"));
  } catch (error) {
    console.error(`@vercel/functions could not be loaded (${error.message}).`);
  }
}

export function keepAlive(promise) {
  if (waitUntil) waitUntil(promise);
  return promise;
}

export function runLater(work) {
  if (waitUntil) {
    keepAlive(Promise.resolve().then(work).catch(() => {}));
    return;
  }
  setImmediate(() => Promise.resolve().then(work).catch(() => {}));
}
