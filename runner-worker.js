// Runs candidate code off the main thread, so an infinite loop can be stopped by terminating this worker.
// One worker per language. Messages in: {id, code}. Messages out: {id, kind: 'out'|'err'|'table'|'done'|'ready', ...}.
/* global loadPyodide, initSqlJs */

const lang = new URL(self.location.href).searchParams.get('lang');
const post = msg => self.postMessage(msg);
let ready = null;

if (lang === 'python') {
  importScripts('./vendor/pyodide/pyodide.js');
  ready = loadPyodide({ indexURL: new URL('./vendor/pyodide/', self.location.href).href }).then(py => {
    py.setStdin({ stdin: () => null });
    return py;
  });
} else if (lang === 'sql') {
  importScripts('./vendor/sql/sql-wasm.js');
  ready = initSqlJs({ locateFile: f => new URL('./vendor/sql/' + f, self.location.href).href });
} else {
  ready = Promise.resolve(null);
}
ready.then(() => post({ kind: 'ready' })).catch(e => post({ kind: 'fatal', text: String(e && e.message || e) }));

const fmt = v => {
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v, null, 0) ?? String(v); } catch { return String(v); }
};

self.onmessage = async ({ data }) => {
  const { id, code, seed } = data;
  const engine = await ready;
  try {
    if (lang === 'python') {
      engine.setStdout({ batched: s => post({ id, kind: 'out', text: s }) });
      engine.setStderr({ batched: s => post({ id, kind: 'err', text: s }) });
      // A fresh namespace per run, so earlier runs do not leak variables
      const ns = engine.globals.get('dict')();
      await engine.runPythonAsync(code, { globals: ns });
      ns.destroy();
    } else if (lang === 'sql') {
      const db = new engine.Database();
      if (seed) db.run(seed);
      const results = db.exec(code);
      if (results.length === 0) post({ id, kind: 'out', text: `OK (${db.getRowsModified()} row(s) changed)` });
      for (const r of results.slice(-5)) post({ id, kind: 'table', columns: r.columns, rows: r.values.slice(0, 200), total: r.values.length });
      db.close();
    } else {
      const log = (kind) => (...args) => post({ id, kind, text: args.map(fmt).join(' ') });
      const sandboxConsole = { log: log('out'), info: log('out'), debug: log('out'), warn: log('err'), error: log('err') };
      // eslint-disable-next-line no-new-func
      const fn = new Function('console', `"use strict";\n${code}`);
      const result = fn(sandboxConsole);
      if (result && typeof result.then === 'function') await result;
    }
    post({ id, kind: 'done', ok: true });
  } catch (e) {
    const text = String(e && (e.message || e)).split('\n').slice(-12).join('\n');
    post({ id, kind: 'err', text });
    post({ id, kind: 'done', ok: false });
  }
};
