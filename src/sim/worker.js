import { buildModel, runSim } from './engine.js';

self.onmessage = (e) => {
  const { data, settings, id } = e.data;
  try {
    const model = buildModel(data, settings);
    const result = runSim(model, (p) => self.postMessage({ id, progress: p }));
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack ? err.stack : err) });
  }
};
