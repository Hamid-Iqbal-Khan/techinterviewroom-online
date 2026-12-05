// Main-thread side of code execution: lazily starts a worker per language and enforces a time limit.
import { SQL_SEED } from './sql-bank.js';

const RUN_LIMIT_MS = 10_000;
const LOAD_LIMIT_MS = 90_000;
const workers = new Map();
let nextId = 1;

function workerFor(lang) {
  let w = workers.get(lang);
  if (!w) {
    const worker = new Worker(new URL(`./runner-worker.js?lang=${lang}`, import.meta.url));
    w = { worker, ready: null };
    w.ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('The runtime took too long to load. Check the connection and try again.')), LOAD_LIMIT_MS);
      const onMsg = ({ data }) => {
        if (data.kind === 'ready') { clearTimeout(t); worker.removeEventListener('message', onMsg); resolve(); }
        if (data.kind === 'fatal') { clearTimeout(t); reject(new Error(data.text)); }
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', e => { clearTimeout(t); reject(new Error(e.message || 'Could not start the runtime')); });
    });
    workers.set(lang, w);
  }
  return w;
}

/**
 * Runs code and streams output. onOutput receives {kind: 'out'|'err'|'table'|'info', text?, columns?, rows?}.
 * Resolves with {ok, ms, timedOut}.
 */
export async function runCode(lang, code, onOutput) {
  const w = workerFor(lang);
  if (lang === 'python') onOutput({ kind: 'info', text: 'Starting Python… (the first run loads the runtime, about 10 MB)' });
  try {
    await w.ready;
  } catch (e) {
    workers.delete(lang);
    w.worker.terminate();
    onOutput({ kind: 'err', text: e.message });
    return { ok: false, ms: 0, timedOut: false };
  }
  const id = nextId++;
  const started = performance.now();
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      // Infinite loop or very slow code: kill the worker; the next run starts a fresh one
      w.worker.terminate();
      workers.delete(lang);
      onOutput({ kind: 'err', text: `Stopped after ${RUN_LIMIT_MS / 1000} s (time limit). Is there an infinite loop?` });
      resolve({ ok: false, ms: RUN_LIMIT_MS, timedOut: true });
    }, RUN_LIMIT_MS);
    const onMsg = ({ data }) => {
      if (data.id !== id) return;
      if (data.kind === 'done') {
        clearTimeout(timer);
        w.worker.removeEventListener('message', onMsg);
        resolve({ ok: data.ok, ms: Math.round(performance.now() - started), timedOut: false });
      } else onOutput(data);
    };
    w.worker.addEventListener('message', onMsg);
    w.worker.postMessage({ id, code, seed: lang === 'sql' ? SQL_SEED : undefined });
  });
}

/** Plain-text rendering of an output stream, for the console, the interviewer and the report. */
export function outputToText(items) {
  return items
    .map(o => {
      if (o.kind === 'table') {
        const widths = o.columns.map((c, i) => Math.min(28, Math.max(String(c).length, ...o.rows.map(r => String(r[i] ?? 'NULL').length))));
        const line = cells => cells.map((c, i) => String(c ?? 'NULL').slice(0, 28).padEnd(widths[i])).join(' | ');
        const more = o.total > o.rows.length ? `\n… ${o.total - o.rows.length} more rows` : '';
        return [line(o.columns), widths.map(w => '-'.repeat(w)).join('-+-'), ...o.rows.map(line)].join('\n') + `\n(${o.total} row${o.total === 1 ? '' : 's'})` + more;
      }
      return o.text;
    })
    .join('\n');
}
