// Automation worker: one per platform, run by the main process as an Electron
// utilityProcess. It drives hidden windows of the automation host (the app's
// own Chromium, see automation/electron/electron-mode.js) with the reused
// Playwright code (automation/vendor/browser.js) over CDP.
//
// Env (set by main): JG_ELECTRON_PLATFORM, SOCIAL_SESSION_STATE.
// From the POC's src/worker.js (Electron mode only); see automation/SOURCE.md.

// utilityProcess talks over process.parentPort. electron-adapter.js and this
// file use process.send / process.on('message') like the POC's forked worker,
// so map one onto the other.
if (process.parentPort) {
  const port = process.parentPort;
  process.send = (message) => { port.postMessage(message); return true; };
  port.on('message', (event) => process.emit('message', event.data));
}

// Forward browser.js progress logs to the app.
for (const level of ['log', 'warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    process.send({ type: 'log', level, text: args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') });
  };
}

const platform = process.env.JG_ELECTRON_PLATFORM || '';
if (!['linkedin', 'reddit', 'x'].includes(platform)) throw new Error(`JG_ELECTRON_PLATFORM must be linkedin, reddit or x (got "${platform}").`);

// browser.js launches "Chrome" through playwright.chromium.launch; here that
// returns the Electron browser (hidden windows of the automation host for
// this platform's session). browser.js itself is unchanged.
const playwright = require('playwright');
const electron = require('./electron-adapter')(playwright, platform);
playwright.chromium.launch = async () => electron.browser;

const { commands, fail } = require('./commands')({ platform, electron });

// One job at a time (browser.js shares one browser/context per process).
let chain = Promise.resolve();
process.on('message', (msg) => {
  if (!msg || msg.type !== 'request') return;
  if (msg.cmd === 'shutdown') {
    electron.closeAll().catch(() => {}).finally(() => process.exit(0));
    return;
  }
  chain = chain.then(async () => {
    const started = Date.now();
    try {
      const fn = commands[msg.cmd];
      if (!fn) fail(`Unknown command ${msg.cmd}`, 'BAD_INPUT');
      const value = await fn(msg.args || {});
      process.send({ type: 'response', id: msg.id, ok: true, value, ms: Date.now() - started });
    } catch (e) {
      process.send({ type: 'response', id: msg.id, ok: false, error: String((e && e.message) || e), code: (e && e.code) || '', submissionPhase: e && e.submissionPhase, ms: Date.now() - started });
    }
  });
});
process.send({ type: 'ready', platform });
