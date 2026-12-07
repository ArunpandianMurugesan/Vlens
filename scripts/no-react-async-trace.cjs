// Preloaded into the dev server (see dev-app.mjs). Dev only.
//
// React's dev build (inside Next's app-page runtime) installs an async_hooks
// hook that records a stack trace for every async step, file reads and writes
// included, and links each step to the one before it, for its "async debug
// info" in React DevTools. Vlens never ends some async work: it polls session
// files, watches PRs and streams Claude's output. Those chains never end, so
// the dev server grew by about 2 GB an hour until Next restarted it at 80% of
// its memory limit, killing every Claude reply running inside it.
//
// This hands React's hook a no-op instead. Everything else, Next's own hooks
// included, gets the real one.
const asyncHooks = require("node:async_hooks");

const createHook = asyncHooks.createHook;
const fromReactRuntime = () => /next[\\/]dist[\\/]compiled[\\/]next-server[\\/]app-page[^\\/]*\.runtime\.dev\.js/.test(new Error().stack ?? "");
const noop = { enable: () => noop, disable: () => noop };

asyncHooks.createHook = function (callbacks) {
  if (!fromReactRuntime()) return createHook.call(this, callbacks);
  globalThis.__vlensBlockedReactAsyncHooks = (globalThis.__vlensBlockedReactAsyncHooks ?? 0) + 1; // to check it's working
  return noop;
};
