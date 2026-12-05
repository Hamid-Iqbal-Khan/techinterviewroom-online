// Interviewer side: plan the interview, run the room, score the candidate and export the report.
import { byId, CODING_LANGUAGES, LANGUAGES } from './languages.js';
import { outputToText } from './runner.js';
import { SQL_QUESTIONS, SQL_SCHEMA_TEXT } from './sql-bank.js';
import {
  $, $$, app, clock, closeModal, debounce, duration, editor, esc, inviteUrl, md, modal, now, peerOptions, randomId,
  requirePeer, store, tabs, toast, topbar,
} from './util.js';
import { acquire, attach, audioTrack, setOverlay, videoPanelHtml, videoTrack } from './media.js';
import { Whiteboard } from './whiteboard.js';

// ---------------------------------------------------------------- question bank
let bankCache = null;
async function loadBank() {
  if (bankCache) return bankCache;
  let app = [];
  try {
    const res = await fetch('./questions.json', { cache: 'force-cache' });
    if (res.ok) app = await res.json();
  } catch { /* offline: SQL questions and custom ones still work */ }
  bankCache = [...app, ...SQL_QUESTIONS];
  return bankCache;
}

const PROMPTS = {
  coding: 'Write a working solution in the language of your choice. Talk through your approach, its time and space complexity, and the edge cases.',
  design: 'Walk through requirements, rough estimates, APIs, the data model and an architecture that grows stage by stage. Draw it on the Whiteboard tab.',
  concepts: 'Answer in your own words, as you would out loud. Cover how it works, the trade-offs and a real example.',
  data: 'Explain your approach out loud, then write the SQL or Python in the editor. State assumptions, metrics and how you would validate the result.',
  ai: 'Explain the concept and trade-offs out loud; sketch code or formulas in the editor where helpful. Mention how you would evaluate it.',
};
export function planItemFromBank(q) {
  if (q.track === 'sql') return { id: q.id, type: 'coding', track: 'sql', category: 'SQL', title: q.question, prompt: q.prompt, language: 'sql', reference: q.answer, followUps: q.followUps || [] };
  const type = q.track === 'coding' ? 'coding' : 'qa';
  return { id: q.id, type, track: q.track, category: q.category, title: q.question, prompt: PROMPTS[q.track] || PROMPTS.concepts, language: null, reference: (q.definition ? `**Definition:** ${q.definition}\n\n` : '') + q.answer, followUps: q.followUps || [] };
}
const kindTag = p => (p.track === 'sql' ? ['sql', 'SQL'] : p.type === 'coding' ? ['coding', 'CODING'] : p.track === 'design' ? ['design', 'DESIGN'] : ['', 'Q&A']);

// ---------------------------------------------------------------- setup
export async function hostSetup() {
  const draft = { title: 'Senior Backend Engineer Interview', candidate: '', warnings: 2, fullscreen: true, blockPaste: true, language: 'java', allowSwitch: true, video: 'builtin', screenShare: false, plan: [], ...store.get('ipx:draft') };
  if (draft.warnings === undefined || draft.warnings === null) draft.warnings = 2;
  const save = () => store.set('ipx:draft', draft);
  app().innerHTML =
    topbar(`<a class="pill dark" href="./">Live home</a>`) +
    `<main class="page">
      <div class="eyebrow">Step 1 of 2 · Set up the interview</div>
      <h1>Plan your interview</h1>
      <p class="lead">Mix Q&amp;A, coding, SQL and system design. Set the screen rules, then create the room and share the link.</p>
      <div class="grid2">
        <div class="stack">
          <div class="card stack">
            <h2>Details</h2>
            <label class="field">Interview title<input id="f-title" class="input" value="${esc(draft.title)}" /></label>
            <label class="field">Candidate name (optional)<input id="f-cand" class="input" value="${esc(draft.candidate)}" placeholder="e.g. Priya Sharma" /></label>
            <div class="grid2" style="gap:10px">
              <label class="field">Default coding language
                <select id="f-lang" class="input">${CODING_LANGUAGES.filter(l => l.id !== 'sql').map(l => `<option value="${l.id}">${l.label}</option>`).join('')}</select></label>
              <label class="field">Language choice
                <select id="f-switch" class="input"><option value="1">Candidate can switch</option><option value="0">Locked to default</option></select></label>
            </div>
          </div>
          <div class="card stack">
            <h2>Video</h2>
            <label class="field">How you talk to the candidate
              <select id="f-video" class="input">
                <option value="builtin">Built-in video call in this room (no other app needed)</option>
                <option value="external">We're on Teams / Zoom / Meet (camera shown in a corner here)</option>
              </select></label>
            <p class="faint" id="f-video-help" style="margin:0"></p>
            <label class="check"><input id="f-screen" type="checkbox" ${draft.screenShare ? 'checked' : ''}/> <span><b>Require entire-screen share</b> to this room. You watch the candidate's whole screen in a Screen tab; if they stop sharing, they are blocked until they share again.</span></label>
          </div>
          <div class="card stack">
            <h2>Screen rules</h2>
            <label class="field">When the candidate leaves the screen
              <select id="f-warn" class="input">
                <option value="2">Warn twice, end the interview the 3rd time (recommended)</option>
                <option value="1">Warn once, end the interview the 2nd time</option>
                <option value="3">Warn three times, end the interview the 4th time</option>
                <option value="0">End the interview the 1st time</option>
              </select></label>
            <label class="check"><input id="f-fs" type="checkbox" ${draft.fullscreen ? 'checked' : ''}/> <span><b>Require full screen.</b> Leaving full screen counts as leaving the screen.</span></label>
            <label class="check"><input id="f-paste" type="checkbox" ${draft.blockPaste ? 'checked' : ''}/> <span><b>Block pasting</b> into the editor and notes (attempts are reported).</span></label>
          </div>
          <div class="card">
            <div class="row" style="justify-content:space-between"><h2 style="margin:0">Interview plan</h2><span id="plan-count" class="pill neutral"></span></div>
            <div id="plan" style="margin-top:12px"></div>
            <button id="create" class="btn primary big" style="width:100%;margin-top:14px">Create room and get the link →</button>
          </div>
        </div>
        <div class="stack">
          <div class="card">
            <h2>Question bank</h2>
            <div class="seg" id="bank-track">
              <button data-t="all" class="on">All</button><button data-t="concepts">Backend</button><button data-t="coding">Coding</button><button data-t="sql">SQL</button><button data-t="design">System design</button><button data-t="frontend">Frontend</button><button data-t="data">Data</button><button data-t="ai">AI/ML</button></div>
            <input id="bank-search" class="input" placeholder="Search, e.g. kafka, two pointers, salary" aria-label="Search the question bank" />
            <div id="bank" class="bank-list"><p class="faint" style="padding:12px">Loading questions…</p></div>
          </div>
          <div class="card stack">
            <h2>Add your own question</h2>
            <div class="seg" id="c-type"><button data-t="qa" class="on">Q&amp;A</button><button data-t="coding">Coding</button><button data-t="sql">SQL</button><button data-t="design">System design</button></div>
            <label class="field">Question<input id="c-title" class="input" placeholder="e.g. Reverse a linked list in place" /></label>
            <label class="field">Details for the candidate<textarea id="c-prompt" class="input" placeholder="Constraints, examples, what you expect"></textarea></label>
            <button id="c-add" class="btn">+ Add to plan</button>
          </div>
        </div>
      </div>
    </main>`;
  $('#f-warn').value = String(draft.warnings);
  $('#f-lang').value = draft.language;
  $('#f-switch').value = draft.allowSwitch ? '1' : '0';
  const bind = (id, key, get = e => e.target.value) => ($(id).oninput = $(id).onchange = e => { draft[key] = get(e); save(); });
  bind('#f-title', 'title');
  bind('#f-cand', 'candidate');
  bind('#f-lang', 'language');
  bind('#f-switch', 'allowSwitch', e => e.target.value === '1');
  bind('#f-warn', 'warnings', e => Number(e.target.value));
  bind('#f-fs', 'fullscreen', e => e.target.checked);
  bind('#f-paste', 'blockPaste', e => e.target.checked);
  bind('#f-screen', 'screenShare', e => e.target.checked);
  const videoHelp = () => ($('#f-video-help').textContent = draft.video === 'external'
    ? 'The candidate keeps the Teams/Zoom/Meet call for sound and shares their entire screen there. This room shows their camera as a floating picture in a corner (so it appears in the shared screen) and sends you a silent copy as a backup. Their camera is still required.'
    : 'Both of you see and hear each other here. You can turn your camera and microphone off; the candidate\'s camera is required and cannot be turned off.');
  $('#f-video').value = draft.video;
  $('#f-video').onchange = e => { draft.video = e.target.value; save(); videoHelp(); };
  videoHelp();

  const renderPlan = () => {
    $('#plan-count').textContent = `${draft.plan.length} question${draft.plan.length === 1 ? '' : 's'}`;
    $('#create').disabled = draft.plan.length === 0;
    $('#plan').innerHTML = draft.plan.length
      ? draft.plan.map((p, i) => {
          const [cls, label] = kindTag(p);
          return `<div class="plan-item"><span class="n">${i + 1}</span><span class="q"><span class="tag ${cls}">${label}</span>${esc(p.title)}</span>
          <button class="btn small ghost" data-up="${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn small ghost" data-rm="${i}" title="Remove">✕</button></div>`;
        }).join('')
      : `<p class="muted">No questions yet. Add some from the bank or write your own.</p>`;
    $$('[data-rm]').forEach(b => (b.onclick = () => { draft.plan.splice(Number(b.dataset.rm), 1); save(); renderPlan(); renderBank(); }));
    $$('[data-up]').forEach(b => (b.onclick = () => { const i = Number(b.dataset.up); [draft.plan[i - 1], draft.plan[i]] = [draft.plan[i], draft.plan[i - 1]]; save(); renderPlan(); }));
  };
  let track = 'all';
  const bank = await loadBank();
  const renderBank = () => {
    const words = $('#bank-search').value.toLowerCase().split(/\s+/).filter(Boolean);
    const items = bank
      .filter(q => track === 'all' || q.track === track)
      .filter(q => words.every(w => (q.question + ' ' + q.category).toLowerCase().includes(w)))
      .slice(0, 150);
    const inPlan = new Set(draft.plan.map(p => p.id));
    $('#bank').innerHTML = items.length
      ? items.map(q => {
          const [cls] = kindTag(planItemFromBank(q));
          return `<div class="bank-item"><span class="q"><span class="tag ${cls}">${esc(q.category)}</span>${esc(q.question)}</span>
          <button class="btn small ${inPlan.has(q.id) ? '' : 'primary'}" data-add="${esc(q.id)}" ${inPlan.has(q.id) ? 'disabled' : ''}>${inPlan.has(q.id) ? 'Added' : '+ Add'}</button></div>`;
        }).join('')
      : `<p class="faint" style="padding:12px">No matches.</p>`;
    $$('[data-add]').forEach(b => (b.onclick = () => { draft.plan.push(planItemFromBank(bank.find(q => q.id === b.dataset.add))); save(); renderPlan(); renderBank(); }));
  };
  $('#bank-search').oninput = renderBank;
  $$('#bank-track button').forEach(b => (b.onclick = () => { track = b.dataset.t; $$('#bank-track button').forEach(x => x.classList.toggle('on', x === b)); renderBank(); }));

  let ctype = 'qa';
  $$('#c-type button').forEach(b => (b.onclick = () => { ctype = b.dataset.t; $$('#c-type button').forEach(x => x.classList.toggle('on', x === b)); }));
  $('#c-add').onclick = () => {
    const title = $('#c-title').value.trim();
    if (!title) return toast('Write the question first.');
    const track = ctype === 'qa' ? 'concepts' : ctype;
    draft.plan.push({
      id: 'custom-' + now(), type: ctype === 'coding' || ctype === 'sql' ? 'coding' : 'qa', track, category: 'Custom', title,
      prompt: $('#c-prompt').value.trim() || (ctype === 'sql' ? 'Write the query against the sample database.' : PROMPTS[track] || PROMPTS.concepts),
      language: ctype === 'sql' ? 'sql' : null, reference: '', followUps: [],
    });
    $('#c-title').value = $('#c-prompt').value = '';
    save();
    renderPlan();
  };
  $('#create').onclick = () => {
    const id = randomId();
    store.set('ipx:host:' + id, {
      id, title: draft.title || 'Interview', candidateName: draft.candidate, createdAt: now(),
      rules: { warnings: draft.warnings, fullscreen: draft.fullscreen, blockPaste: draft.blockPaste, language: draft.language, allowSwitch: draft.allowSwitch, video: draft.video, screenShare: draft.screenShare },
      plan: draft.plan, current: -1, answers: {}, langs: {}, runs: {}, history: {}, deadlines: {}, scores: {}, notes: {}, done: {},
      whiteboard: [], candidateNotes: '', events: [], scorecard: { rubric: {}, recommendation: null, summary: '' },
      violations: 0, status: 'waiting', candidateKey: null, startedAt: null, endedAt: null, endReason: null,
    });
    location.hash = '#host=' + id;
  };
  renderPlan();
  renderBank();
}

// ---------------------------------------------------------------- live console
const RUBRIC = [
  ['problem', 'Problem solving'],
  ['code', 'Code quality'],
  ['knowledge', 'Technical knowledge'],
  ['design', 'System design'],
  ['communication', 'Communication'],
];
const LEVELS = ['', 'Poor', 'Mixed', 'Good', 'Excellent'];
const RECS = [['strong-no', 'Strong no'], ['no', 'No hire'], ['yes', 'Hire'], ['strong-yes', 'Strong hire']];

export function hostConsole(id) {
  const key = 'ipx:host:' + id;
  const s = store.get(key);
  if (!s) {
    app().innerHTML = topbar() + `<div class="center-screen"><div class="card narrow"><h2>Room not found on this device</h2>
      <p class="muted">Interview rooms are kept in the browser that created them. Open the room from that browser, or create a new one.</p>
      <a class="btn primary" href="#host">Create a room</a></div></div>`;
    return;
  }
  // Rooms created by an older version lack the newer fields
  Object.assign(s, { langs: {}, runs: {}, history: {}, deadlines: {}, whiteboard: [], candidateNotes: '', scorecard: { rubric: {}, recommendation: null, summary: '' }, ...s });
  if (!requirePeer()) return;
  let conn = null;
  let live = { visible: true, focused: true, fullscreen: null, typing: 0, camera: null, face: null, mic: null };
  // ---- video: the interviewer may turn camera and microphone off; the candidate's camera is always on
  let localStream = null;
  let mediaCall = null;
  let camOn = true;
  let micOn = true;
  const save = debounce(() => store.set(key, s), 300);
  const saveNow = () => store.set(key, s);
  const log = (text, level = '') => { s.events.push({ at: now(), text, level }); save(); renderLog(); };
  const send = msg => conn?.open && conn.send(msg);
  const ended = () => s.status === 'ended' || s.status === 'terminated';
  const W = () => s.rules.warnings;
  const external = s.rules.video === 'external';
  const langOf = i => s.langs[i] || s.plan[i]?.language || (s.plan[i]?.type === 'coding' ? s.rules.language : 'text');
  const questionMsg = i => {
    const q = s.plan[i];
    return {
      t: 'question', index: i, total: s.plan.length, deadline: s.deadlines[i] || null,
      q: { title: q.title, type: q.type, track: q.track, prompt: q.prompt, language: q.language || null, schema: q.track === 'sql' ? SQL_SCHEMA_TEXT : null },
      answer: s.answers[i] ?? null, lang: s.langs[i] || null,
    };
  };

  app().innerHTML =
    topbar(`<span id="h-status" class="pill dark"></span><span id="h-timer" class="pill dark mono">0:00</span>
      <button id="h-end" class="btn small danger">End interview</button>`) +
    `<main class="workspace">
      <section class="stack">
        <div class="panel" style="padding:10px">
          ${external
            ? videoPanelHtml({ remoteLabel: `${esc(s.candidateName || 'Candidate')} · camera`, canToggleCamera: false, canToggleMic: false, selfView: false, cameraLabel: false, note: 'Talk on Teams / Zoom / Meet. This is a silent copy of the candidate\'s camera.' })
            : videoPanelHtml({ remoteLabel: esc(s.candidateName || 'Candidate'), canToggleCamera: true, canToggleMic: true })}
        </div>
        <div class="panel">
          <div class="eyebrow">Invite the candidate</div>
          <h3>${esc(s.title)}</h3>
          <div class="invite"><code class="mono" id="h-link">${esc(inviteUrl(id))}</code><button id="h-copy" class="btn small primary">Copy</button></div>
          <p class="faint">Keep this tab open during the interview; the room lives in it.</p>
        </div>
        <div class="panel">
          <div class="row" style="justify-content:space-between"><h3 style="margin:0">Question plan</h3>
            <label class="faint" style="display:flex;gap:6px;align-items:center">Time limit
              <select id="h-limit" class="input" style="margin:0;width:auto;padding:4px 8px"><option value="0">None</option><option value="10">10 min</option><option value="15">15 min</option><option value="20">20 min</option><option value="30">30 min</option><option value="45">45 min</option></select></label></div>
          <div id="h-plan" style="margin-top:10px"></div>
          <button id="h-next" class="btn primary" style="width:100%;margin-top:10px">Send next question →</button>
        </div>
      </section>
      <section class="stack">
        <div class="panel" id="h-center">
          <div class="row" style="justify-content:space-between"><div class="eyebrow" id="h-qlabel" style="margin:0">No question sent yet</div><span id="h-typing" class="faint"></span></div>
          <div class="question-title" id="h-qtitle">Send the first question from your plan when the candidate has joined.</div>
          <div class="tabbar">
            <button data-tab="code" class="on">&lt;/&gt; Code</button><button data-tab="board">✏️ Whiteboard</button><button data-tab="notes">📝 Candidate notes</button><button data-tab="playback">⏯ Playback</button>${s.rules.screenShare ? '<button data-tab="screen">🖥 Screen</button>' : ''}</div>
          <div data-pane="code">
            <div class="row" style="margin:8px 0"><span class="pill neutral" id="h-lang">–</span><span class="faint" id="h-deadline"></span></div>
            <div class="live-editor" id="h-editor"></div>
            <div class="console" id="h-console"><div class="console-head">Candidate's last run</div><pre id="h-output" class="console-body">Nothing run yet.</pre></div>
          </div>
          <div data-pane="board" class="hidden"><div class="board-host" id="h-board"></div></div>
          <div data-pane="notes" class="hidden"><pre class="notes-view" id="h-cnotes">The candidate has not written notes yet.</pre></div>
          <div data-pane="screen" class="hidden"><div class="v-tile screen-tile"><video id="h-screen" autoplay playsinline muted></video>
            <div class="v-overlay" id="v-screen-ov"><div class="v-avatar">🖥</div><div id="v-screen-msg">The candidate's screen appears here once they share it.</div></div></div></div>
          <div data-pane="playback" class="hidden">
            <div class="row" style="margin:8px 0"><input type="range" id="h-pb" min="0" max="0" value="0" style="flex:1" aria-label="Playback position" /><span class="faint mono" id="h-pblabel">–</span></div>
            <div class="live-editor" id="h-pbeditor"></div>
          </div>
          <div id="h-grade" class="row hidden" style="margin-top:12px">
            <b>Score</b><span class="stars" id="h-stars"></span>
            <input id="h-note" class="input" style="margin:0;flex:1;min-width:200px" placeholder="Private notes on this answer" />
          </div>
          <details class="answer-ref hidden" id="h-ref"><summary>Reference answer and follow-ups (only you can see this)</summary><div class="md" id="h-refbody"></div></details>
        </div>
      </section>
      <section class="stack">
        <div class="panel">
          <div class="eyebrow">Screen integrity · live</div>
          <div id="h-banner"></div>
          <div class="integrity" style="margin-top:10px">
            <div class="stat"><div class="v" id="h-warn"></div><div class="l">Screen exits (ends at)</div></div>
            <div class="stat"><div class="v" id="h-paste">0</div><div class="l">Paste attempts</div></div>
            <div class="stat"><div class="v" id="h-focus">–</div><div class="l">On the interview screen</div></div>
            <div class="stat"><div class="v" id="h-fs">–</div><div class="l">Full screen</div></div>
            <div class="stat"><div class="v" id="h-cam">–</div><div class="l">Candidate camera</div></div>
            <div class="stat"><div class="v" id="h-face">–</div><div class="l">Face in view</div></div>
            ${s.rules.screenShare ? '<div class="stat"><div class="v" id="h-scr">–</div><div class="l">Screen share</div></div>' : ''}
          </div>
          <h3 style="margin-top:14px">Timeline</h3>
          <div class="log" id="h-log"></div>
        </div>
        <div class="panel stack">
          <h3>Message the candidate</h3>
          <div class="row"><input id="h-msg" class="input" style="margin:0;flex:1" placeholder="e.g. Consider the empty-array case" /><button id="h-send" class="btn">Send</button></div>
        </div>
        <div class="panel stack">
          <h3>Scorecard</h3>
          <div id="h-rubric"></div>
          <div class="seg rec" id="h-rec">${RECS.map(([k, l]) => `<button data-rec="${k}">${l}</button>`).join('')}</div>
          <textarea id="h-summary" class="input" placeholder="Overall summary: strengths, concerns, level"></textarea>
          <button id="h-report" class="btn primary" style="width:100%">⬇ Download interview report</button>
        </div>
      </section>
    </main>`;

  const viewer = editor($('#h-editor'), { value: '', mode: 'text/x-java', readOnly: true });
  const pbViewer = editor($('#h-pbeditor'), { value: '', mode: 'text/x-java', readOnly: true });
  let board = null;
  const setTab = tabs($('#h-center'), name => {
    if (name === 'board' && !board) {
      board = new Whiteboard($('#h-board'), { items: s.whiteboard, onOp: op => { applyBoard(op, false); send({ t: 'wb', op }); } });
    }
    if (name === 'playback') renderPlayback();
    if (name === 'code') viewer.refresh();
  });
  const applyBoard = (op, remote = true) => {
    if (remote && board) board.apply(op);
    // Keep the stored copy in step with the board (also when the tab has never been opened)
    if (op.op === 'add') s.whiteboard.push(op.item);
    else if (op.op === 'remove') s.whiteboard = s.whiteboard.filter(i => !op.ids.includes(i.id));
    else if (op.op === 'update') s.whiteboard = s.whiteboard.map(i => (i.id === op.item.id ? op.item : i));
    else if (op.op === 'clear') s.whiteboard = [];
    else if (op.op === 'sync') s.whiteboard = op.items;
    save();
  };

  const pastes = () => s.events.filter(e => /paste/i.test(e.text)).length;
  function renderStatus() {
    const online = !!conn?.open;
    const st = { waiting: ['Waiting for candidate', 'dark'], lobby: ['Candidate in lobby', 'warn'], live: [online ? 'Live' : 'Candidate offline', online ? 'ok' : 'warn'], ended: ['Ended', 'neutral'], terminated: ['Terminated', 'bad'] }[s.status];
    $('#h-status').className = 'pill ' + st[1];
    $('#h-status').innerHTML = `<span class="dot ${s.status === 'live' && online ? 'live' : ''}"></span>${esc(s.candidateName ? s.candidateName + ' · ' : '')}${st[0]}`;
    $('#h-warn').textContent = `${s.violations} / ${W() + 1}`;
    $('#h-warn').style.color = s.violations > W() ? 'var(--danger)' : s.violations ? 'var(--warning)' : '';
    $('#h-paste').textContent = String(pastes());
    const here = live.visible && live.focused;
    $('#h-focus').textContent = s.status !== 'live' || !online ? '–' : here ? '✓ Yes' : '✗ Away';
    $('#h-focus').style.color = s.status === 'live' && online ? (here ? 'var(--success)' : 'var(--danger)') : '';
    $('#h-fs').textContent = !s.rules.fullscreen ? 'Not required' : live.fullscreen === null || !online ? '–' : live.fullscreen ? '✓ On' : '✗ Off';
    const camText = !online || live.camera === null ? '–' : live.camera ? '✓ On' : '✗ Off';
    $('#h-cam').textContent = camText;
    $('#h-cam').style.color = online && live.camera === false ? 'var(--danger)' : online && live.camera ? 'var(--success)' : '';
    const faceText = { ok: '✓ Yes', none: '✗ No face', multiple: '⚠ 2+ faces', unavailable: 'n/a' }[live.face] || '–';
    $('#h-face').textContent = online ? faceText : '–';
    if ($('#h-scr')) {
      $('#h-scr').textContent = !online || live.screen === undefined ? '–' : live.screen ? '✓ Sharing' : '✗ Stopped';
      $('#h-scr').style.color = online && live.screen === false ? 'var(--danger)' : online && live.screen ? 'var(--success)' : '';
    }
    $('#h-face').style.color = !online ? '' : live.face === 'ok' ? 'var(--success)' : live.face === 'none' || live.face === 'multiple' ? 'var(--danger)' : '';
    $('#v-badges').innerHTML = online && live.face && live.face !== 'ok' && live.face !== 'unavailable'
      ? `<span class="v-alert">${live.face === 'none' ? 'No face in view' : 'More than one face'}</span>` : online && live.camera === false ? '<span class="v-alert">Camera off</span>' : '';
    const left = W() + 1 - s.violations;
    $('#h-banner').innerHTML =
      s.status === 'terminated'
        ? `<div class="banner bad">⛔ Interview ended automatically: ${esc(s.endReason || 'the candidate left the screen too many times')}.</div>`
        : s.status === 'ended'
          ? `<div class="banner info">Interview ended${s.endReason ? ': ' + esc(s.endReason) : ''}. Fill in the scorecard and download the report.</div>`
          : s.violations > 0
            ? `<div class="banner warn">⚠️ Warned ${s.violations} time${s.violations === 1 ? '' : 's'} for leaving the screen. ${left === 1 ? 'The next exit ends the interview.' : `${left} more exits end the interview.`}</div>`
            : s.status === 'waiting'
              ? `<div class="banner info">Waiting for the candidate to open the link.</div>`
              : `<div class="banner ok">✓ No screen exits so far.</div>`;
    $('#h-end').disabled = ended();
    $('#h-next').disabled = ended() || s.current >= s.plan.length - 1;
  }
  function renderPlan() {
    $('#h-plan').innerHTML = s.plan
      .map((p, i) => {
        const [cls, label] = kindTag(p);
        return `<div class="plan-item ${i === s.current ? 'current' : ''} ${s.done[i] ? 'done' : ''}">
        <span class="n">${s.done[i] ? '✓' : i + 1}</span><span class="q"><span class="tag ${cls}">${label}</span>${esc(p.title)}</span>
        ${s.scores[i] ? `<span class="faint">${'★'.repeat(s.scores[i])}</span>` : ''}
        <button class="btn small ${i === s.current ? '' : 'ghost'}" data-send="${i}" ${ended() ? 'disabled' : ''}>${i === s.current ? 'Resend' : 'Send'}</button></div>`;
      })
      .join('');
    $$('[data-send]').forEach(b => (b.onclick = () => sendQuestion(Number(b.dataset.send))));
  }
  function renderQuestion() {
    const i = s.current;
    if (i < 0) return;
    const q = s.plan[i];
    const [, label] = kindTag(q);
    $('#h-qlabel').textContent = `Question ${i + 1} of ${s.plan.length} · ${label}${s.done[i] ? ' · candidate marked done' : ''}`;
    $('#h-qtitle').textContent = q.title;
    const lang = byId(langOf(i));
    $('#h-lang').textContent = lang.label;
    viewer.setOption('mode', lang.mode);
    pbViewer.setOption('mode', lang.mode);
    const text = s.answers[i] ?? '';
    if (viewer.getValue() !== text) viewer.setValue(text);
    const run = s.runs[i];
    $('#h-output').textContent = run ? `${run.ok ? '✓' : '✗'} ${byId(run.lang).label} · ${run.ms} ms · ${clock(run.at)}\n\n${run.output || '(no output)'}` : 'Nothing run yet.';
    $('#h-output').classList.toggle('err', !!run && !run.ok);
    $('#h-grade').classList.remove('hidden');
    $('#h-stars').innerHTML = [1, 2, 3, 4, 5].map(n => `<button data-star="${n}" class="${(s.scores[i] || 0) >= n ? 'on' : ''}" aria-label="${n} stars">★</button>`).join('');
    $$('[data-star]').forEach(b => (b.onclick = () => { s.scores[i] = Number(b.dataset.star); save(); renderQuestion(); renderPlan(); }));
    $('#h-note').value = s.notes[i] || '';
    $('#h-note').oninput = e => { s.notes[i] = e.target.value; save(); };
    const ref = q.reference || '';
    const fups = (q.followUps || []).map(f => `<h4>Follow-up: ${esc(f.question)}</h4>${md(f.answer)}`).join('');
    $('#h-ref').classList.toggle('hidden', !ref && !fups);
    $('#h-refbody').innerHTML = md(ref) + fups;
    renderDeadline();
  }
  function renderDeadline() {
    const d = s.deadlines[s.current];
    $('#h-deadline').textContent = d ? (d > now() ? `⏱ ${duration(d - now())} left` : '⏱ Time is up') : '';
  }
  function renderPlayback() {
    const h = s.history[s.current] || [];
    const pb = $('#h-pb');
    pb.max = String(Math.max(0, h.length - 1));
    if (Number(pb.value) > h.length - 1 || !pb.dataset.touched) pb.value = pb.max;
    const show = () => {
      const snap = h[Number(pb.value)];
      pbViewer.setValue(snap ? snap.text : '');
      $('#h-pblabel').textContent = snap ? `${clock(snap.t)} · ${Number(pb.value) + 1}/${h.length} · ${snap.text.length} chars` : 'No history yet';
      setTimeout(() => pbViewer.refresh(), 0);
    };
    pb.oninput = () => { pb.dataset.touched = '1'; show(); };
    show();
  }
  function renderLog() {
    $('#h-log').innerHTML = [...s.events].reverse().map(e => `<div class="log-item ${e.level}"><time>${clock(e.at)}</time><span>${esc(e.text)}</span></div>`).join('') || '<p class="faint">Nothing yet.</p>';
    renderStatus();
  }
  function renderScorecard() {
    $('#h-rubric').innerHTML = RUBRIC.map(([k, label]) => `<div class="rubric-row"><span>${label}</span><span class="rubric-levels">${[1, 2, 3, 4]
      .map(n => `<button data-rub="${k}" data-lv="${n}" class="${s.scorecard.rubric[k] === n ? 'on' : ''}" title="${LEVELS[n]}">${n}</button>`).join('')}</span></div>`).join('') +
      `<p class="faint" style="margin:4px 0 0">1 Poor · 2 Mixed · 3 Good · 4 Excellent. Leave a row empty if not assessed.</p>`;
    $$('[data-rub]').forEach(b => (b.onclick = () => {
      const k = b.dataset.rub, n = Number(b.dataset.lv);
      s.scorecard.rubric[k] = s.scorecard.rubric[k] === n ? undefined : n;
      save();
      renderScorecard();
    }));
    $$('[data-rec]').forEach(b => {
      b.classList.toggle('on', s.scorecard.recommendation === b.dataset.rec);
      b.onclick = () => { s.scorecard.recommendation = b.dataset.rec; save(); renderScorecard(); };
    });
    $('#h-summary').value = s.scorecard.summary || '';
  }
  $('#h-summary').oninput = e => { s.scorecard.summary = e.target.value; save(); };

  function sendQuestion(i) {
    if (ended()) return;
    const limit = Number($('#h-limit').value);
    if (i !== s.current || limit) {
      s.current = i;
      s.deadlines[i] = limit ? now() + limit * 60_000 : s.deadlines[i] || null;
      saveNow();
      log(`Sent question ${i + 1}: ${s.plan[i].title}${limit ? ` (${limit} min)` : ''}`);
    }
    send(questionMsg(i));
    renderPlan();
    renderQuestion();
    renderStatus();
    if (s.plan[i].track === 'design') setTab('board');
  }
  function endInterview(reason) {
    if (ended()) return;
    s.status = 'ended';
    s.endedAt = now();
    s.endReason = reason;
    saveNow();
    send({ t: 'end', reason });
    setTimeout(() => mediaCall?.close(), 600);
    log('Interviewer ended the interview');
    renderPlan();
  }

  async function startCamera() {
    const { stream, error, noMic } = await acquire();
    if (!stream) {
      setOverlay('local', 'Camera blocked');
      $('#v-retry').classList.remove('hidden');
      $('#v-note').textContent = error;
      return false;
    }
    localStream = stream;
    $('#v-retry').classList.add('hidden');
    $('#v-note').textContent = noMic ? 'No microphone: the candidate will not hear you.' : '';
    applyLocal();
    attach($('#v-local'), stream, { muted: true });
    return true;
  }
  function applyLocal() {
    if (external) return;
    const v = videoTrack(localStream), a = audioTrack(localStream);
    if (v) v.enabled = camOn;
    if (a) a.enabled = micOn;
    setOverlay('local', !localStream ? 'Camera off' : camOn ? null : 'Camera off');
    $('#v-cam').textContent = camOn ? '📷 Camera on' : '📷 Camera off';
    $('#v-cam').classList.toggle('off', !camOn);
    $('#v-cam').setAttribute('aria-pressed', String(camOn));
    $('#v-mic').textContent = micOn ? '🎙 Mic on' : '🔇 Mic off';
    $('#v-mic').classList.toggle('off', !micOn);
    $('#v-mic').setAttribute('aria-pressed', String(micOn));
    send({ t: 'media', cam: camOn && !!videoTrack(localStream), mic: micOn && !!audioTrack(localStream) });
  }
  let screenCall = null;
  function onCall(call) {
    // Only the current candidate may call
    if (!conn || call.peer !== conn.peer) return call.close();
    if (call.metadata?.kind === 'screen') {
      screenCall?.close();
      screenCall = call;
      call.answer();
      call.on('stream', remote => { attach($('#h-screen'), remote, { muted: true }); setOverlay('screen', null); });
      call.on('close', () => { if (screenCall === call) { screenCall = null; setOverlay('screen', 'Screen share disconnected'); } });
      return;
    }
    mediaCall?.close();
    mediaCall = call;
    call.answer(localStream || undefined);
    call.on('stream', remote => {
      attach($('#v-remote'), remote);
      setOverlay('remote', null);
    });
    call.on('close', () => { if (mediaCall === call) { mediaCall = null; setOverlay('remote', 'Candidate video disconnected'); } });
  }
  if (!external) {
    $('#v-cam').onclick = async () => {
      if (!localStream) { if (await startCamera()) send({ t: 'recall' }); return; }
      camOn = !camOn;
      applyLocal();
    };
    $('#v-mic').onclick = () => { micOn = !micOn; applyLocal(); };
  }
  $('#v-retry').onclick = async () => { if (await startCamera()) send({ t: 'recall' }); };
  setOverlay('remote', 'The candidate\'s video appears here when they join');

  function onConnection(c) {
    c.on('data', msg => handle(c, msg));
    c.on('close', () => {
      if (c !== conn) return;
      conn = null;
      live.camera = live.face = null;
      live.screen = undefined;
      setOverlay('remote', 'Candidate disconnected');
      if (s.status === 'live') log('Candidate disconnected (closed or lost the page)', 'warn');
      renderStatus();
    });
  }
  function handle(c, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'knock') {
      if (s.candidateKey && msg.key !== s.candidateKey && s.status !== 'waiting' && s.status !== 'lobby') {
        c.send({ t: 'reject', reason: 'This interview room already has a candidate.' });
        setTimeout(() => c.close(), 300);
        return;
      }
      if (ended() && msg.key === s.candidateKey) return c.send({ t: 'end', reason: s.endReason || 'ended', terminated: s.status === 'terminated' });
      if (ended()) return c.send({ t: 'reject', reason: 'This interview has finished.' });
      c.send({ t: 'lobby', title: s.title, name: s.candidateName || '', rules: s.rules });
      if (s.status === 'waiting') { s.status = 'lobby'; saveNow(); log('Candidate opened the link'); }
      return;
    }
    if (msg.t === 'hello') {
      if (s.candidateKey && msg.key !== s.candidateKey && s.status !== 'waiting' && s.status !== 'lobby') return c.send({ t: 'reject', reason: 'This interview room already has a candidate.' });
      if (ended()) return c.send({ t: 'end', reason: s.endReason || 'ended', terminated: s.status === 'terminated' });
      const rejoin = s.candidateKey === msg.key && s.startedAt;
      if (conn && conn !== c) conn.close();
      conn = c;
      s.candidateKey = msg.key;
      s.candidateName = String(msg.name || s.candidateName || 'Candidate').slice(0, 80);
      s.status = 'live';
      s.startedAt ||= now();
      s.violations = Math.max(s.violations, Number(msg.violations) || 0);
      saveNow();
      log(rejoin ? `${s.candidateName} reconnected` : `${s.candidateName} joined and started the interview`, 'good');
      c.send({ t: 'welcome', violations: s.violations, rules: s.rules, whiteboard: s.whiteboard });
      c.send({ t: 'media', cam: camOn && !!videoTrack(localStream), mic: micOn && !!audioTrack(localStream) });
      setOverlay('remote', 'Connecting video…');
      if (s.current >= 0) c.send(questionMsg(s.current));
      renderStatus();
      return;
    }
    if (c !== conn) return;
    switch (msg.t) {
      case 'answer': {
        if (typeof msg.text !== 'string' || msg.index !== s.current) return;
        const text = msg.text.slice(0, 200_000);
        s.answers[msg.index] = text;
        if (msg.lang && byId(msg.lang).id === msg.lang) s.langs[msg.index] = msg.lang;
        const h = (s.history[msg.index] ||= []);
        const last = h[h.length - 1];
        if (!last || now() - last.t > 2500) h.push({ t: now(), text });
        else last.text = text;
        if (h.length > 600) h.splice(1, 1);
        save();
        const lang = byId(langOf(msg.index));
        if ($('#h-lang').textContent !== lang.label) { $('#h-lang').textContent = lang.label; viewer.setOption('mode', lang.mode); pbViewer.setOption('mode', lang.mode); }
        if (viewer.getValue() !== text) {
          const scroll = viewer.getScrollInfo();
          viewer.setValue(text);
          viewer.scrollTo(scroll.left, scroll.top);
          if (msg.cursor) viewer.setCursor(msg.cursor);
        }
        $('#h-typing').textContent = `✎ typing… ${text.length} chars`;
        clearTimeout(live.typing);
        live.typing = setTimeout(() => ($('#h-typing').textContent = `${text.length} chars`), 1500);
        break;
      }
      case 'run':
        if (typeof msg.index !== 'number') return;
        s.runs[msg.index] = { lang: msg.lang, ok: !!msg.ok, ms: Number(msg.ms) || 0, output: String(msg.output || '').slice(0, 20_000), at: now() };
        save();
        log(`Ran ${byId(msg.lang).label} code: ${msg.ok ? 'finished' : 'error'} in ${msg.ms} ms`, msg.ok ? '' : 'warn');
        if (msg.index === s.current) renderQuestion();
        break;
      case 'wb':
        if (msg.op && typeof msg.op === 'object') applyBoard(msg.op);
        break;
      case 'notes':
        s.candidateNotes = String(msg.text || '').slice(0, 50_000);
        $('#h-cnotes').textContent = s.candidateNotes || 'The candidate has not written notes yet.';
        save();
        break;
      case 'status':
        live = { ...live, visible: !!msg.visible, focused: !!msg.focused, fullscreen: msg.fullscreen };
        renderStatus();
        break;
      case 'camera': {
        const on = !!msg.on;
        if (live.camera !== null && live.camera !== on) log(on ? 'Candidate camera is back on' : `Candidate camera turned off: ${String(msg.reason || 'unknown reason').slice(0, 120)}`, on ? 'good' : 'bad');
        live.camera = on;
        setOverlay('remote', on ? null : 'Candidate camera is off');
        renderStatus();
        break;
      }
      case 'face': {
        const st = String(msg.state);
        if (live.face !== st && (st === 'none' || st === 'multiple')) log(st === 'none' ? 'No face visible on the candidate camera' : `${Number(msg.count) || 2} faces visible on the candidate camera`, 'bad');
        else if (live.face && live.face !== 'ok' && live.face !== 'unavailable' && st === 'ok') log('Candidate face back in view', 'good');
        live.face = st;
        renderStatus();
        break;
      }
      case 'screen': {
        const on = !!msg.on;
        if (live.screen !== undefined && live.screen !== on) log(on ? 'Candidate is sharing the entire screen again' : `Candidate stopped sharing the screen`, on ? 'good' : 'bad');
        else if (on) log('Candidate is sharing the entire screen', 'good');
        live.screen = on;
        setOverlay('screen', on ? null : 'The candidate stopped sharing their screen');
        renderStatus();
        break;
      }
      case 'mic':
        log(msg.on ? 'Candidate unmuted the microphone' : 'Candidate muted the microphone', msg.on ? '' : 'warn');
        live.mic = !!msg.on;
        break;
      case 'event':
        log(String(msg.text).slice(0, 300), msg.level === 'bad' ? 'bad' : msg.level === 'warn' ? 'warn' : '');
        break;
      case 'violation': {
        s.violations = Math.max(s.violations, Number(msg.count) || 0);
        log(`Left the screen (${s.violations} of ${W() + 1}): ${msg.reason}${msg.final ? '. Interview ended automatically.' : '. Candidate was warned and resumed.'}`, msg.final ? 'bad' : 'warn');
        if (msg.final) {
          s.status = 'terminated';
          s.endedAt = now();
          s.endReason = `left the screen ${s.violations} times (last: ${msg.reason})`;
          setTimeout(() => mediaCall?.close(), 600);
          saveNow();
          renderPlan();
        }
        renderStatus();
        break;
      }
      case 'done':
        s.done[msg.index] = true;
        save();
        log(`Candidate marked question ${msg.index + 1} as done`, 'good');
        renderPlan();
        renderQuestion();
        break;
      case 'reply':
        log(`Candidate: ${String(msg.text).slice(0, 300)}`);
        toast(`Candidate: ${String(msg.text).slice(0, 140)}`);
        break;
    }
  }

  let peer;
  function connectPeer(attempt = 0) {
    peer = new window.Peer(id, peerOptions());
    peer.on('open', () => renderStatus());
    peer.on('connection', onConnection);
    peer.on('call', onCall);
    peer.on('error', err => {
      if (err.type === 'unavailable-id' && attempt < 10) {
        peer.destroy();
        setTimeout(() => connectPeer(attempt + 1), 3000);
      } else if (['network', 'server-error', 'socket-error'].includes(err.type)) toast('Connection to the broker was lost; reconnecting…');
      else if (err.type !== 'peer-unavailable') toast('Connection error: ' + err.type);
    });
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 2000); });
  }

  $('#h-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(inviteUrl(id)); toast('Invite link copied'); } catch { toast('Select the link and copy it'); }
  };
  $('#h-next').onclick = () => sendQuestion(Math.min(s.plan.length - 1, s.current + 1));
  $('#h-send').onclick = () => {
    const text = $('#h-msg').value.trim();
    if (!text) return;
    if (!conn?.open) return toast('The candidate is not connected.');
    send({ t: 'message', text });
    log(`You: ${text}`);
    $('#h-msg').value = '';
  };
  $('#h-msg').onkeydown = e => e.key === 'Enter' && $('#h-send').click();
  $('#h-end').onclick = () => {
    const m = modal(`<div class="big-icon">🏁</div><h2>End the interview?</h2><p>The candidate's editor locks and they see that the interview is over.</p>
      <div class="row" style="justify-content:center"><button class="btn" id="m-no">Cancel</button><button class="btn danger" id="m-yes">End interview</button></div>`);
    $('#m-no', m).onclick = closeModal;
    $('#m-yes', m).onclick = () => { closeModal(); endInterview('ended by the interviewer'); };
  };
  $('#h-report').onclick = () => {
    saveNow();
    let png = null;
    if (s.whiteboard.length) {
      if (!board) setTab('board');
      board.render();
      png = board.toPNG();
    }
    downloadReport(s, png);
  };
  setInterval(() => {
    $('#h-timer').textContent = s.startedAt ? duration((s.endedAt || now()) - s.startedAt) : '0:00';
    if (s.current >= 0) renderDeadline();
  }, 1000);
  window.addEventListener('beforeunload', e => { saveNow(); if (s.status === 'live') { e.preventDefault(); e.returnValue = ''; } });
  if (!external) startCamera();
  if (s.candidateNotes) $('#h-cnotes').textContent = s.candidateNotes;

  renderPlan();
  renderQuestion();
  renderLog();
  renderScorecard();
  connectPeer();
}

// ---------------------------------------------------------------- report
function downloadReport(s, boardPng) {
  const W = s.rules.warnings;
  const scored = Object.values(s.scores);
  const avg = scored.length ? (scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(1) : null;
  const rec = RECS.find(([k]) => k === s.scorecard.recommendation)?.[1] || 'Not given';
  const outcome = s.status === 'terminated' ? `Ended automatically: ${s.endReason}` : s.status === 'ended' ? 'Completed' : s.status;
  const pre = t => `<pre>${esc(t)}</pre>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(s.candidateName || 'Candidate')} · ${esc(s.title)}</title>
<style>
  body{font:14px/1.55 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#171a2e;background:#f6f7fb;margin:0}
  main{max-width:900px;margin:0 auto;padding:32px 24px 60px}
  h1{font-size:26px;margin:0 0 4px;letter-spacing:-.5px} h2{font-size:18px;margin:28px 0 10px} h3{font-size:15px;margin:18px 0 6px}
  .muted{color:#5d6280} .card{background:#fff;border:1px solid #e3e5f0;border-radius:14px;padding:16px 18px;margin-top:12px}
  .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:10px} .k{font-size:11px;color:#9196b0;font-weight:800;text-transform:uppercase;letter-spacing:1px} .v{font-size:18px;font-weight:900}
  .rec{display:inline-block;padding:4px 12px;border-radius:999px;font-weight:900;background:#eeebff;color:#6b5be2}
  .bad{color:#dc2626} .warn{color:#d97706}
  pre{background:#141526;color:#e4e6f5;padding:12px 14px;border-radius:10px;overflow:auto;font:12.5px/1.55 'JetBrains Mono',ui-monospace,monospace;white-space:pre-wrap}
  table{border-collapse:collapse;width:100%} td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #e3e5f0;font-size:13px}
  img{max-width:100%;border:1px solid #e3e5f0;border-radius:12px} @media print{body{background:#fff} .card{break-inside:avoid}}
</style></head><body><main>
<div class="k">Interview report</div>
<h1>${esc(s.candidateName || 'Candidate')}</h1>
<div class="muted">${esc(s.title)} · ${new Date(s.startedAt || s.createdAt).toLocaleString()} · duration ${s.startedAt ? duration((s.endedAt || now()) - s.startedAt) : 'not started'}</div>
<div class="card grid">
  <div><div class="k">Recommendation</div><div class="v"><span class="rec">${esc(rec)}</span></div></div>
  <div><div class="k">Average question score</div><div class="v">${avg ? avg + ' / 5' : '–'}</div></div>
  <div><div class="k">Screen exits</div><div class="v ${s.violations > W ? 'bad' : s.violations ? 'warn' : ''}">${s.violations}<span style="font-size:12px;font-weight:700;color:#5d6280"> · ${W} warning${W === 1 ? '' : 's'} allowed, exit ${W + 1} ends it</span></div></div>
  <div><div class="k">Camera and face alerts</div><div class="v ${s.events.some(e => /camera turned off|No face|faces visible/.test(e.text)) ? 'warn' : ''}">${s.events.filter(e => /camera turned off/.test(e.text)).length} camera off · ${s.events.filter(e => /No face|faces visible/.test(e.text)).length} face</div></div>
  <div><div class="k">Outcome</div><div class="v" style="font-size:14px">${esc(outcome)}</div></div>
</div>
<h2>Scorecard</h2>
<div class="card"><table>${RUBRIC.map(([k, l]) => `<tr><td>${l}</td><td><b>${s.scorecard.rubric[k] ? `${s.scorecard.rubric[k]} · ${LEVELS[s.scorecard.rubric[k]]}` : '<span class="muted">Not assessed</span>'}</b></td></tr>`).join('')}</table>
${s.scorecard.summary ? `<h3>Summary</h3><p>${esc(s.scorecard.summary).replace(/\n/g, '<br>')}</p>` : ''}</div>
<h2>Questions</h2>
${s.plan.map((q, i) => {
    const run = s.runs[i];
    const langId = s.langs[i] || q.language || (q.type === 'coding' ? s.rules.language : null);
    const lang = langId && langId !== 'text' ? byId(langId).label : q.track === 'design' ? 'System design (see whiteboard)' : null;
    return `<div class="card"><div class="k">Question ${i + 1}${lang ? ' · ' + esc(lang) : ''}${s.scores[i] ? ` · score ${'★'.repeat(s.scores[i])}${'☆'.repeat(5 - s.scores[i])}` : ''}</div>
    <h3 style="margin-top:4px">${esc(q.title)}</h3>
    ${s.notes[i] ? `<p><b>Interviewer notes:</b> ${esc(s.notes[i])}</p>` : ''}
    ${s.answers[i]?.trim() ? pre(s.answers[i]) : `<p class="muted">${q.track === 'design' ? 'Answered on the whiteboard.' : 'No written answer.'}</p>`}
    ${run ? `<div class="k">Last run · ${run.ok ? 'finished' : 'error'} · ${run.ms} ms</div>${pre(run.output || '(no output)')}` : ''}</div>`;
  }).join('')}
${boardPng ? `<h2>Whiteboard</h2><img src="${boardPng}" alt="Whiteboard">` : ''}
${s.candidateNotes ? `<h2>Candidate notes</h2>${pre(s.candidateNotes)}` : ''}
<h2>Timeline</h2>
<div class="card"><table>${s.events.map(e => `<tr><td class="muted" style="white-space:nowrap">${clock(e.at)}</td><td class="${e.level}">${esc(e.text)}</td></tr>`).join('')}</table></div>
<p class="muted" style="margin-top:24px">Generated by Tech Interview Room Live (techinterviewroom.online). Open in a browser and print to save as PDF.</p>
</main></body></html>`;
  const blob = new Blob([html], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(s.candidateName || 'candidate').replace(/\W+/g, '-')}-interview-report.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export { LANGUAGES };
