// Multi-file projects in the live room: a file tree with an editor, a live preview for frontend projects
// (React, Vue, plain HTML/CSS/JS, run in a sandboxed iframe), static checks and an endpoint list for
// Spring Boot projects, and a .zip export so the interviewer can run any project locally.
import { $, $$, editor, esc } from './util.js';
import { templateOf } from './project-templates.js';

export const MAX_PROJECT_BYTES = 400_000;
export const MAX_FILES = 60;

export function modeFor(path) {
  const ext = path.split('.').pop().toLowerCase();
  return {
    java: 'text/x-java', kt: 'text/x-kotlin', xml: 'application/xml', properties: 'text/x-properties', yml: 'text/x-yaml', yaml: 'text/x-yaml',
    js: 'text/jsx', jsx: 'text/jsx', mjs: 'text/javascript', ts: 'text/typescript-jsx', tsx: 'text/typescript-jsx', json: 'application/json',
    html: 'text/html', htm: 'text/html', vue: 'text/html', css: 'text/css', sql: 'text/x-sql', py: 'python',
  }[ext] || 'text/plain';
}

export const cloneFiles = files => Object.fromEntries(Object.entries(files || {}).map(([k, v]) => [k, String(v)]));
export const projectSize = files => Object.entries(files).reduce((n, [k, v]) => n + k.length + v.length, 0);

/** Cleans a path typed by a user: forward slashes, no leading slash, no "..", sensible characters only. */
export function cleanPath(p) {
  const parts = String(p || '').trim().replace(/\\/g, '/').split('/').filter(x => x && x !== '.' && x !== '..');
  const path = parts.join('/');
  return /^[\w.\-/ @]+$/.test(path) && path.length <= 160 ? path : '';
}

/** A file tree (folders collapsed into indented groups) plus an editor for the selected file. */
export class ProjectEditor {
  /**
   * host: element to render into. opts: { readOnly, onChange(files, active), onSelect(path), onEvent(text) }
   */
  constructor(host, opts = {}) {
    this.opts = opts;
    this.files = {};
    this.active = null;
    this.readOnly = !!opts.readOnly;
    host.innerHTML = `
      <div class="proj">
        <aside class="proj-tree">
          <div class="proj-tree-head"><span>Files</span>${this.readOnly ? '' : '<span><button class="btn small ghost" data-pact="new" title="New file">＋</button><button class="btn small ghost" data-pact="rename" title="Rename or move the open file">✎</button><button class="btn small ghost" data-pact="delete" title="Delete the open file">🗑</button></span>'}</div>
          <div class="proj-files" role="listbox" aria-label="Project files"></div>
        </aside>
        <div class="proj-main"><div class="proj-path mono"></div><div class="proj-editor"></div></div>
      </div>`;
    this.root = host.firstElementChild;
    this.cm = editor($('.proj-editor', this.root), { value: '', readOnly: this.readOnly, mode: 'text/plain', lineWrapping: false, indentUnit: 4, tabSize: 4, extraKeys: { Tab: c => c.replaceSelection('    ') } });
    this.cm.on('changes', (_, changes) => {
      if (this.silent || !this.active) return;
      this.files[this.active] = this.cm.getValue();
      if (changes.some(c => c.origin !== 'setValue')) opts.onChange?.(this.files, this.active);
    });
    if (!this.readOnly) {
      $$('[data-pact]', this.root).forEach(b => (b.onclick = () => this.action(b.dataset.pact)));
    }
  }

  setFiles(files, active) {
    this.files = cloneFiles(files);
    const paths = Object.keys(this.files);
    if (!active || !(active in this.files)) active = this.active in this.files ? this.active : paths[0] || null;
    this.renderTree();
    this.select(active, { quiet: true, force: true });
  }

  /** Updates contents from the other side without moving the reader's own scroll position. */
  updateFiles(files, followActive) {
    const prev = this.active;
    this.files = cloneFiles(files);
    this.renderTree();
    const next = followActive && followActive in this.files ? followActive : prev in this.files ? prev : Object.keys(this.files)[0] || null;
    if (next !== prev) return this.select(next, { quiet: true, force: true });
    const text = this.files[next] ?? '';
    if (this.cm.getValue() !== text) {
      const scroll = this.cm.getScrollInfo();
      this.silent = true;
      this.cm.setValue(text);
      this.silent = false;
      this.cm.scrollTo(scroll.left, scroll.top);
    }
  }

  select(path, { quiet = false, force = false } = {}) {
    if (!force && path === this.active) return;
    this.active = path;
    this.silent = true;
    this.cm.setOption('mode', path ? modeFor(path) : 'text/plain');
    this.cm.setValue(path ? this.files[path] ?? '' : '');
    this.cm.clearHistory();
    this.silent = false;
    $('.proj-path', this.root).textContent = path || 'No file open';
    $$('.proj-file', this.root).forEach(el => el.classList.toggle('on', el.dataset.path === path));
    setTimeout(() => this.cm.refresh(), 0);
    if (!quiet) this.opts.onSelect?.(path);
  }

  renderTree() {
    const paths = Object.keys(this.files).sort((a, b) => {
      const da = a.includes('/'), db = b.includes('/');
      return da === db ? a.localeCompare(b) : da ? -1 : 1;
    });
    let lastDir = null;
    const rows = [];
    for (const p of paths) {
      const i = p.lastIndexOf('/');
      const dir = i >= 0 ? p.slice(0, i) : '';
      if (dir !== lastDir && dir) rows.push(`<div class="proj-dir" title="${esc(dir)}">📁 ${esc(dir)}</div>`);
      lastDir = dir;
      rows.push(`<button class="proj-file ${dir ? 'in' : ''} ${p === this.active ? 'on' : ''}" data-path="${esc(p)}" role="option" title="${esc(p)}">${fileIcon(p)} ${esc(p.slice(i + 1))}</button>`);
    }
    const list = $('.proj-files', this.root);
    list.innerHTML = rows.join('') || '<p class="faint" style="padding:8px">No files.</p>';
    $$('.proj-file', list).forEach(b => (b.onclick = () => this.select(b.dataset.path)));
  }

  action(kind) {
    if (kind === 'new') {
      const base = this.active?.includes('/') ? this.active.slice(0, this.active.lastIndexOf('/') + 1) : '';
      const path = cleanPath(window.prompt('New file path (folders are created automatically)', base));
      if (!path) return;
      if (path in this.files) return this.select(path);
      if (Object.keys(this.files).length >= MAX_FILES) return window.alert(`A project can have at most ${MAX_FILES} files.`);
      this.files[path] = starterFor(path);
      this.renderTree();
      this.select(path);
      this.opts.onEvent?.(`Created ${path}`);
    } else if (kind === 'rename' && this.active) {
      const path = cleanPath(window.prompt('Rename or move to', this.active));
      if (!path || path === this.active) return;
      if (path in this.files) return window.alert('A file with that name already exists.');
      this.files[path] = this.files[this.active];
      delete this.files[this.active];
      this.opts.onEvent?.(`Renamed ${this.active} to ${path}`);
      this.active = null;
      this.renderTree();
      this.select(path);
    } else if (kind === 'delete' && this.active) {
      if (!window.confirm(`Delete ${this.active}?`)) return;
      delete this.files[this.active];
      this.opts.onEvent?.(`Deleted ${this.active}`);
      this.active = null;
      this.renderTree();
      this.select(Object.keys(this.files)[0] || null);
    } else return;
    this.opts.onChange?.(this.files, this.active);
  }

  refresh() { this.cm.refresh(); }
  focus() { this.cm.focus(); }
}

function fileIcon(p) {
  const ext = p.split('.').pop();
  return { java: '☕', xml: '🧩', properties: '⚙️', yml: '⚙️', yaml: '⚙️', jsx: '⚛️', tsx: '⚛️', js: '📜', ts: '📜', css: '🎨', html: '🌐', json: '🧾', md: '📝', vue: '🟩' }[ext] || '📄';
}

function starterFor(path) {
  const m = /src\/(?:main|test)\/java\/(.+)\/([A-Za-z_]\w*)\.java$/.exec(path);
  if (m) return `package ${m[1].replace(/\//g, '.')};\n\npublic class ${m[2]} {\n\n}\n`;
  if (/\.jsx$/.test(path)) {
    const name = path.split('/').pop().replace(/\.jsx$/, '');
    return `export default function ${name.replace(/\W/g, '') || 'Component'}() {\n  return <div>${name}</div>;\n}\n`;
  }
  return '';
}

// ---------------------------------------------------------------- frontend preview

const vendorUrl = name => new URL(`./vendor/${name}`, import.meta.url).href;

/**
 * Builds a complete HTML document for a sandboxed iframe from the project files: CSS and plain scripts are
 * inlined; module entry points (JSX, TS or ES imports) are compiled in the iframe with Babel and linked with
 * a tiny CommonJS loader, where 'react', 'react-dom/client' and 'vue' resolve to bundled browser builds.
 */
export function buildPreview(files, templateId) {
  const html = files['index.html'] || files['public/index.html'] || '<!doctype html><html><body><div id="root"></div><div id="app"></div></body></html>';
  const resolveFile = src => {
    const p = cleanPath(src.split('?')[0]);
    return p in files ? p : null;
  };
  let entry = null;
  let doc = html
    .replace(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi, (tag, href) => {
      const p = /stylesheet/i.test(tag) ? resolveFile(href) : null;
      return p ? `<style data-file="${esc(p)}">\n${files[p]}\n</style>` : tag;
    })
    .replace(/<script\b([^>]*)src=["']([^"']+)["']([^>]*)><\/script>/gi, (tag, a, src, b) => {
      const p = resolveFile(src);
      if (!p) return tag;
      const needsBuild = /\.(jsx|tsx?|mjs)$/.test(p) || /type=["']module["']/i.test(a + b) || /^\s*(import|export)\s/m.test(files[p]);
      if (needsBuild) { entry ||= p; return ''; }
      return `<script data-file="${esc(p)}">\n${files[p].replace(/<\/script/gi, '<\\/script')}\n</script>`;
    });
  const libs = [];
  if (entry) {
    const src = Object.entries(files).filter(([p]) => /\.(jsx?|tsx?|mjs)$/.test(p)).map(([, v]) => v).join('\n');
    libs.push(vendorUrl('babel.min.js'));
    if (/from\s+['"]react(-dom)?/.test(src) || templateId === 'react') libs.push(vendorUrl('react.production.min.js'), vendorUrl('react-dom.production.min.js'));
    if (/from\s+['"]vue['"]/.test(src) || templateId === 'vue') libs.push(vendorUrl('vue.global.prod.js'));
  }
  const modules = entry ? Object.fromEntries(Object.entries(files).filter(([p]) => /\.(jsx?|tsx?|mjs|css|json)$/.test(p))) : {};
  const head = `
<script>
(function () {
  var post = function (kind, text) { try { parent.postMessage({ __tirPreview: true, kind: kind, text: String(text) }, '*'); } catch (e) {} };
  var fmt = function (a) { return Array.prototype.map.call(a, function (x) { try { return typeof x === 'string' ? x : JSON.stringify(x); } catch (e) { return String(x); } }).join(' '); };
  ['log', 'info', 'warn', 'error'].forEach(function (k) { var o = console[k]; console[k] = function () { post(k === 'log' || k === 'info' ? 'log' : k, fmt(arguments)); o && o.apply(console, arguments); }; });
  window.addEventListener('error', function (e) { post('error', (e.message || 'Error') + (e.filename ? ' (' + e.filename + ':' + e.lineno + ')' : '')); });
  window.addEventListener('unhandledrejection', function (e) { post('error', 'Unhandled promise rejection: ' + (e.reason && e.reason.message || e.reason)); });
  window.__tirShowError = function (msg) {
    post('error', msg);
    var d = document.createElement('pre');
    d.style.cssText = 'position:fixed;inset:auto 8px 8px 8px;max-height:45%;overflow:auto;background:#2a0f14;color:#ffb4bf;padding:12px;border-radius:8px;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;z-index:2147483647';
    d.textContent = msg;
    (document.body || document.documentElement).appendChild(d);
  };
})();
</script>
${libs.map(u => `<script src="${u}"></script>`).join('\n')}
`;
  const runner = entry ? `<script>
(function () {
  var FILES = ${JSON.stringify(modules).replace(/<\/script/gi, '<\\/script')};
  var ENTRY = ${JSON.stringify(entry)};
  var cache = {};
  var EXTS = ['', '.jsx', '.js', '.tsx', '.ts', '.mjs', '.json', '/index.jsx', '/index.js', '/index.tsx', '/index.ts'];
  function norm(path) { var out = []; path.split('/').forEach(function (s) { if (!s || s === '.') return; if (s === '..') out.pop(); else out.push(s); }); return out.join('/'); }
  function resolve(from, spec) {
    var dir = from.indexOf('/') >= 0 ? from.slice(0, from.lastIndexOf('/')) : '';
    var base = spec.charAt(0) === '/' ? norm(spec) : norm(dir + '/' + spec);
    for (var i = 0; i < EXTS.length; i++) if (Object.prototype.hasOwnProperty.call(FILES, base + EXTS[i])) return base + EXTS[i];
    throw new Error('Cannot find module "' + spec + '" imported from ' + from);
  }
  var LIBS = {
    'react': function () { return window.React; },
    'react-dom': function () { return window.ReactDOM; },
    'react-dom/client': function () { return window.ReactDOM; },
    'react/jsx-runtime': function () { return { jsx: React.createElement, jsxs: React.createElement, Fragment: React.Fragment }; },
    'vue': function () { return window.Vue; }
  };
  function load(path) {
    if (cache[path]) return cache[path].exports;
    var module = { exports: {} };
    cache[path] = module;
    var src = FILES[path];
    if (/\\.css$/.test(path)) { var st = document.createElement('style'); st.setAttribute('data-file', path); st.textContent = src; document.head.appendChild(st); return module.exports; }
    if (/\\.json$/.test(path)) { module.exports = JSON.parse(src); return module.exports; }
    var presets = [['react', { runtime: 'classic' }]];
    if (/\\.tsx?$/.test(path)) presets.push(['typescript', { isTSX: true, allExtensions: true }]);
    var code;
    try { code = Babel.transform(src, { filename: path, presets: presets, plugins: ['transform-modules-commonjs'], sourceType: 'module' }).code; }
    catch (e) { throw new Error(path + ': ' + e.message); }
    var req = function (spec) {
      if (LIBS[spec]) { var lib = LIBS[spec](); if (!lib) throw new Error('"' + spec + '" is not available in the preview'); return lib; }
      if (spec.charAt(0) !== '.' && spec.charAt(0) !== '/') throw new Error('Package "' + spec + '" is not available in the preview. Available: react, react-dom, vue.');
      return load(resolve(path, spec));
    };
    new Function('require', 'module', 'exports', 'React', code + '\\n//# sourceURL=' + path)(req, module, module.exports, window.React);
    return module.exports;
  }
  function start() { try { load(ENTRY); } catch (e) { window.__tirShowError(e && e.message || String(e)); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
</script>` : '';
  doc = /<head[^>]*>/i.test(doc) ? doc.replace(/<head[^>]*>/i, m => m + head) : head + doc;
  if (runner) doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>/i, () => runner + '\n</body>') : doc + runner;
  return doc;
}

/** Mounts a preview iframe with a console underneath. Returns { run(files, templateId), destroy() }. */
export function previewPane(host, { onLog } = {}) {
  host.innerHTML = `<div class="preview-wrap">
      <iframe class="preview-frame" title="Project preview" sandbox="allow-scripts allow-modals allow-forms"></iframe>
      <div class="console"><div class="console-head"><span>Console</span><button class="btn small ghost" data-clear>Clear</button></div><pre class="console-body preview-console">Run the preview to see the page and its console here.</pre></div>
    </div>`;
  const frame = $('iframe', host);
  const out = $('.preview-console', host);
  const lines = [];
  const paint = () => { out.textContent = lines.slice(-200).join('\n') || '(no console output)'; out.scrollTop = out.scrollHeight; out.classList.toggle('err', lines.some(l => l.startsWith('✗'))); };
  $('[data-clear]', host).onclick = () => { lines.length = 0; paint(); };
  const onMsg = e => {
    if (e.source !== frame.contentWindow || !e.data?.__tirPreview) return;
    const prefix = e.data.kind === 'error' ? '✗ ' : e.data.kind === 'warn' ? '⚠ ' : '';
    lines.push(prefix + e.data.text);
    paint();
    onLog?.(e.data.kind, e.data.text);
  };
  window.addEventListener('message', onMsg);
  return {
    run(files, templateId) { lines.length = 0; paint(); frame.srcdoc = buildPreview(files, templateId); },
    errors: () => lines.filter(l => l.startsWith('✗')),
    destroy() { window.removeEventListener('message', onMsg); },
  };
}

// ---------------------------------------------------------------- Spring Boot checks

/** Removes comments (keeping line numbers); with blankStrings, also empties string and char literals. */
function stripJava(src, blankStrings = true) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i++; } i++; continue; }
    if (c === '"' || c === "'") {
      const close = c === '"' && src.startsWith('"""', i) ? '"""' : c;
      let j = i + close.length;
      let body = '';
      while (j < src.length && !src.startsWith(close, j) && (close.length === 3 || src[j] !== '\n')) {
        if (src[j] === '\\') { body += src[j] + (src[j + 1] || ''); j += 2; continue; }
        body += src[j++];
      }
      out += close + (blankStrings ? body.replace(/[^\n]/g, '') : body) + close;
      i = j + close.length - 1;
      continue;
    }
    out += c;
  }
  return out;
}

function balanced(src) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  const lines = src.split('\n');
  for (let ln = 0; ln < lines.length; ln++) {
    for (const ch of lines[ln]) {
      if ('([{'.includes(ch)) stack.push([ch, ln + 1]);
      else if (pairs[ch]) {
        const top = stack.pop();
        if (!top || top[0] !== pairs[ch]) return `unexpected "${ch}" on line ${ln + 1}`;
      }
    }
  }
  return stack.length ? `"${stack[stack.length - 1][0]}" opened on line ${stack[stack.length - 1][1]} is never closed` : null;
}

const mappingPath = args => {
  if (!args) return '';
  const m = /(?:value|path)\s*=\s*(?:\{\s*)?"([^"]*)"/.exec(args) || /^\s*(?:\{\s*)?"([^"]*)"/.exec(args);
  return m ? m[1] : '';
};
const joinPath = (a, b) => ('/' + [a, b].map(s => s.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')).replace(/\/+/g, '/');

/**
 * Static checks for a Spring Boot (Maven) project and the list of HTTP endpoints it declares.
 * Returns { checks: [{ level: 'ok'|'warn'|'error', text }], endpoints: [{ method, path, handler, file }] }.
 */
export function analyzeSpring(files) {
  const checks = [];
  const add = (level, text) => checks.push({ level, text });
  const pom = files['pom.xml'];
  if (!pom) add('error', 'pom.xml is missing: Maven cannot build the project.');
  else {
    if (!/spring-boot-starter-parent|spring-boot-dependencies/.test(pom)) add('warn', 'pom.xml does not use spring-boot-starter-parent (or import spring-boot-dependencies), so dependency versions are not managed.');
    if (!/spring-boot-starter-web(flux)?</.test(pom)) add('warn', 'No spring-boot-starter-web dependency: the app will not start an HTTP server.');
    const pb = balanced(pom.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, m => (m.startsWith('</') ? '}' : m.endsWith('/>') || m.startsWith('<?') ? '' : '{')));
    if (pb) add('error', `pom.xml: tags do not match (${pb.replace(/"[{}]"/g, 'a tag')}).`);
    else add('ok', 'pom.xml is well formed and uses Spring Boot.');
  }
  const java = Object.entries(files).filter(([p]) => p.endsWith('.java'));
  if (!java.length) add('error', 'No Java source files.');
  const endpoints = [];
  const apps = [];
  const packages = new Set();
  for (const [path, raw] of java) {
    const src = stripJava(raw);
    const code = stripJava(raw, false);
    const where = /src\/(main|test)\/java\/(.*)\/[^/]+\.java$/.exec(path) || /src\/(main|test)\/java\/()[^/]+\.java$/.exec(path);
    const name = path.split('/').pop().replace(/\.java$/, '');
    const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(src)?.[1] || '';
    if (!where) add('warn', `${path} is outside src/main/java or src/test/java, so Maven will not compile it.`);
    else if ((where[2] || '').replace(/\//g, '.') !== pkg) add('error', `${path}: package "${pkg || '(none)'}" does not match its folder (expected "${(where[2] || '').replace(/\//g, '.') || '(none)'}").`);
    const b = balanced(src);
    if (b) add('error', `${path}: ${b}.`);
    const pub = /\bpublic\s+(?:(?:abstract|final|sealed|non-sealed|static)\s+)*(class|interface|enum|record|@interface)\s+(\w+)/.exec(src);
    if (pub && pub[2] !== name) add('error', `${path}: public ${pub[1]} ${pub[2]} must be in a file named ${pub[2]}.java.`);
    if (where?.[1] === 'main') packages.add(pkg);
    if (/@SpringBootApplication\b/.test(src)) {
      apps.push({ path, pkg });
      if (!/SpringApplication\s*\.\s*run\s*\(/.test(src)) add('error', `${path}: the @SpringBootApplication class has no main method calling SpringApplication.run(...).`);
    }
    if (/@(Rest)?Controller\b/.test(src)) {
      const classMap = /@RequestMapping\s*\(([^)]*)\)\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:public\s+)?(?:final\s+)?class\b/.exec(code);
      const base = classMap ? mappingPath(classMap[1]) : '';
      const re = /@(Get|Post|Put|Delete|Patch|Request)Mapping\s*(?:\(([^)]*)\))?\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:public|protected|private)?\s*(?:static\s+)?[\w<>[\], ?]+\s+(\w+)\s*\(/g;
      let m;
      while ((m = re.exec(code))) {
        if (m[1] === 'Request' && classMap && m.index === classMap.index) continue;
        const method = m[1] === 'Request' ? (/RequestMethod\.(\w+)/.exec(m[2] || '')?.[1] || 'ANY') : m[1].toUpperCase();
        endpoints.push({ method, path: joinPath(base, mappingPath(m[2])), handler: `${name}.${m[3]}()`, file: path });
      }
    }
  }
  if (java.length) {
    if (!apps.length) add('error', 'No class annotated with @SpringBootApplication: there is nothing to start.');
    else if (apps.length > 1) add('error', `More than one @SpringBootApplication class: ${apps.map(a => a.path).join(', ')}.`);
    else {
      const root = apps[0].pkg;
      const outside = [...packages].filter(p => p && root && p !== root && !p.startsWith(root + '.'));
      if (outside.length) add('warn', `Classes in ${outside.join(', ')} are outside ${root}, so component scanning will not find them.`);
      else add('ok', `One application class (${apps[0].path.split('/').pop()}); every component is under ${root || 'the default package'}.`);
    }
  }
  const props = files['src/main/resources/application.properties'] || '';
  const port = /^\s*server\.port\s*=\s*(\d+)/m.exec(props)?.[1] || /^\s*port:\s*(\d+)/m.exec(files['src/main/resources/application.yml'] || '')?.[1] || '8080';
  if (!checks.some(c => c.level === 'error')) add('ok', `No structural problems found. Runs on port ${port} with mvn spring-boot:run.`);
  return { checks, endpoints, port };
}

export function springReportHtml({ checks, endpoints, port }) {
  const icon = { ok: '✓', warn: '⚠', error: '✗' };
  return `<div class="spring-report">
    <ul class="checks">${checks.map(c => `<li class="${c.level}"><span>${icon[c.level]}</span>${esc(c.text)}</li>`).join('')}</ul>
    <h4>Endpoints${endpoints.length ? ` · http://localhost:${esc(port)}` : ''}</h4>
    ${endpoints.length ? `<table class="endpoints">${endpoints.map(e => `<tr><td><span class="verb ${e.method.toLowerCase()}">${esc(e.method)}</span></td><td class="mono">${esc(e.path)}</td><td class="faint mono">${esc(e.handler)}</td></tr>`).join('')}</table>` : '<p class="faint">No @GetMapping / @PostMapping / … handlers found yet.</p>'}
    <p class="faint" style="margin-top:10px">These checks read the code; they do not compile it. Spring Boot needs a Java server to run, so the interviewer can download the project and run it with <code>mvn spring-boot:run</code>.</p>
  </div>`;
}

// ---------------------------------------------------------------- zip export (stored, no compression)

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Builds a .zip (stored entries) of the project inside a top-level folder. */
export function zipProject(files, folder = 'project') {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [path, text] of Object.entries(files)) {
    const name = enc.encode(`${folder}/${path}`);
    const data = enc.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, time, true); local.setUint16(12, date, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
    cen.setUint16(12, time, true); cen.setUint16(14, date, true); cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cenSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, Object.keys(files).length, true); end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

export function downloadProject(files, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(zipProject(files, name));
  a.download = `${name}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const projectFolderName = (templateId, candidate) => `${(candidate || 'candidate').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'candidate'}-${templateOf(templateId).id}`;
