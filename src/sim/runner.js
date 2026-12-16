import SimWorker from './worker.js?worker&inline';
import { buildModel, runGen } from './engine.js';

// Starts a simulation. Uses a Web Worker when served over http(s); browsers block inline workers on
// file:// pages, so when the built index.html is opened by double-click we run the same engine on the main
// thread in small chunks, yielding to the UI between them (the page stays responsive, progress updates).
let counter = 0;
const canWorker = typeof Worker !== 'undefined' && typeof location !== 'undefined' && location.protocol !== 'file:';
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

export function startSim(data, settings, onProgress) {
  if (!canWorker) {
    let cancelled = false;
    const promise = (async () => {
      await tick(20);
      if (cancelled) throw new Error('cancelled');
      const gen = runGen(buildModel(data, settings));
      for (;;) {
        const r = gen.next();
        if (cancelled) throw new Error('cancelled');
        if (r.done) return r.value;
        if (onProgress) onProgress(r.value);
        await tick(0);
      }
    })();
    return { promise, cancel: () => { cancelled = true; }, mainThread: true };
  }
  const worker = new SimWorker();
  const id = ++counter;
  let done = false;
  const promise = new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.progress !== undefined) onProgress && onProgress(m.progress);
      else if (m.error) { done = true; worker.terminate(); reject(new Error(m.error)); }
      else { done = true; worker.terminate(); resolve(m.result); }
    };
    worker.onerror = (e) => { done = true; worker.terminate(); reject(new Error(e.message)); };
    worker.postMessage({ data, settings, id });
  });
  return { promise, cancel: () => { if (!done) { done = true; worker.terminate(); } } };
}
