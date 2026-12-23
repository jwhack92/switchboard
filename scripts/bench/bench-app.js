'use strict';

// The app of a smoke run, with a second debugging connection: to its main process.

const path = require('path');
const { App, Page, waitFor } = require('../smoke/app');
const { pageProbeText } = require('./page-probe');

const SAMPLE_MS = 250;

/** The connection to the main process, where only what Node.js has can be asked for. */
class MainProcess extends Page {
  async open() {
    await waitFor('the connection to the main process', () => this.ws.readyState === 1);
    await this.send('Runtime.enable');
    return this;
  }
}

class BenchApp extends App {
  /** Waits for the window. startedAt: the time of day of the start. */
  static async start(options, profiler) {
    const startedAt = Date.now();
    const app = new BenchApp({ ...options, extraArgs: ['--require', path.join(__dirname, 'main-probe.js'), '--inspect=127.0.0.1:0'] });
    app.startedAt = startedAt;
    let url;
    app.onPrinted = (printed) => { url = url || /Debugger listening on (ws:\/\/127\.0\.0\.1:\S+)/.exec(printed)?.[1]; };
    options.onStart(app);
    await waitFor('the debugging port of the main process', () => { app.assertRunning(); return url; }, 20000);
    app.main = await new MainProcess({ id: 'main', webSocketDebuggerUrl: url }, () => {}).open();
    await profiler.begin('main', app.main);
    app.sampling = app.sampleProcessor();
    [app.page] = await app.windows(1);
    await profiler.begin('page', app.page);
    await app.page.value(pageProbeText);
    return app;
  }

  processes() { return this.main.value('__bench.processes()'); }

  /** Goes on until stopSampling(). usage: [{ from, to, cores }]. */
  async sampleProcessor() {
    this.usage = [];
    let last = { at: Date.now(), used: 0 };
    while (!this.samplingOver) {
      await new Promise((resolve) => setTimeout(resolve, SAMPLE_MS));
      let used;
      try { used = (await this.processes()).reduce((sum, p) => sum + p.cpuSeconds, 0); } catch { continue; }
      const at = Date.now();
      // A process that has ended takes its share out of the sum.
      this.usage.push({ from: last.at, to: at, cores: Math.max(0, used - last.used) * 1000 / (at - last.at) });
      last = { at, used };
    }
  }

  async stopSampling() {
    this.samplingOver = true;
    await this.sampling;
  }

  /** Closes the window, which ends the app. The connection goes first: Node would wait for it at the exit. */
  async quit() {
    await this.stopSampling();
    this.main.ws.terminate();
    await this.closeWindow(this.page);
    await waitFor('the process of the app to end', () => this.exit, 20000);
  }
}

module.exports = { BenchApp };
