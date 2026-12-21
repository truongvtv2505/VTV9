const { parentPort, workerData } = require('worker_threads');
const { analyze } = require('./core.js');
const flag = new Int32Array(workerData.flag);
analyze(workerData.file, workerData.opt, e => parentPort.postMessage(e), () => Atomics.load(flag, 0) === 1)
  .then(r => parentPort.postMessage({ kind: 'done', result: r }))
  .catch(e => parentPort.postMessage({ kind: 'error', text: String(e.message || e) }));
