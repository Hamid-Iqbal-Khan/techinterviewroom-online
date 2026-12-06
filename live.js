// InterviewPrep Live: a two-person interview room that runs entirely in the browser.
//
// The interviewer's page owns the room: it creates a PeerJS peer with a random id and shares the link
// ".../live/#join=<id>". The candidate's page connects to it over a WebRTC data channel (PeerJS's free public
// broker only introduces the two browsers; questions, code, drawings and events then flow directly between them).
//
//   host.js       interviewer: plan, live console, scorecard, report
//   candidate.js  candidate: lobby, editor with Run, whiteboard, notes, screen rules
//   runner.js     Python (Pyodide), JavaScript and SQL (sql.js) execution in Web Workers
//   whiteboard.js shared drawing board;  languages.js  editor languages;  sql-bank.js  SQL questions
import { candidateRoom } from './candidate.js';
import { hostConsole, hostSetup } from './host.js';
import { CODING_LANGUAGES } from './languages.js';
import { accountChip, canHost, requireAccess } from './auth.js';
import { $, app, esc, toast, topbar } from './util.js';

async function route() {
  const [key, value] = location.hash.slice(1).split('=');
  const kind = key === 'host' ? 'host' : key === 'join' && value ? 'join' : 'landing';
  const { profile, open } = await requireAccess(kind);
  if (key === 'host' && value) return hostConsole(value);
  if (key === 'host') return hostSetup();
  if (key === 'join' && value) return candidateRoom(value);
  return landing(profile, open);
}
window.addEventListener('hashchange', () => location.reload());

const FEATURES = [
  ['💻', 'Code in 11 languages', `${CODING_LANGUAGES.map(l => l.label).join(', ')}. Python, JavaScript and SQL run right in the browser.`],
  ['✏️', 'Shared whiteboard', 'Draw architecture diagrams together: boxes, arrows, text and ready-made Client, Service, Cache, Queue and Database shapes.'],
  ['🗄️', 'SQL round', '10 classic SQL questions on a sample database the candidate can query, with reference answers for you.'],
  ['🛡️', 'Screen rules', 'Full screen; two warnings for leaving the screen, the third exit ends the interview. Paste blocked and logged.'],
  ['⏯', 'Live view and playback', 'Watch every keystroke live, then replay how the code evolved, question by question.'],
  ['📋', 'Scorecard and report', 'Per-question stars and notes, a five-area rubric, a hire recommendation and an HTML report with code, output and whiteboard.'],
];

// On techinterviewroom.com the room lives at /live/ next to the app; on techinterviewroom.online it is the whole site.
const PRACTICE_URL = location.pathname.includes('/live/') ? '../' : 'https://techinterviewroom.com/';

function landing(profile, open) {
  const interviewer = open || canHost(profile);
  app().innerHTML =
    topbar(`<a class="pill dark" href="${PRACTICE_URL}">← Practice questions</a>${accountChip(profile)}`) +
    `<main class="page" style="max-width:1000px">
      <div class="eyebrow">Live interview room</div>
      <h1>Run technical interviews live: code, SQL and system design, with screen protection.</h1>
      <p class="lead">Share one link. Push questions, watch the candidate code and draw in real time, and know the moment they leave the screen.</p>
      <div class="grid2">
        ${interviewer ? `<a class="card role-card" href="#host"><div class="icon">🧑‍💼</div><h2>I'm the interviewer</h2>
          <p class="muted">Build a plan from the question bank (backend, frontend, coding, SQL, system design) or your own, create the room and share the link.</p>
          <span class="btn primary">Create an interview room →</span></a>` : ''}
        <div class="card role-card" style="cursor:default"><div class="icon">👩‍💻</div><h2>I'm the candidate</h2>
          <p class="muted">Open the link your interviewer sent you, or paste it here.</p>
          <div class="row"><input id="join-link" class="input" style="margin:0;flex:1" placeholder="Paste invite link" aria-label="Invite link" />
          <button id="join-go" class="btn primary">Join</button></div></div>
      </div>
      <div class="features">${FEATURES.map(([i, t, d]) => `<div class="card feature"><div class="icon">${i}</div><h3>${t}</h3><p class="muted">${esc(d)}</p></div>`).join('')}</div>
      <div class="card" style="margin-top:16px">
        <h2>How the screen rules work</h2>
        <ol class="rules muted">
          <li>The candidate enters <b>full screen</b> to start. You see focus, full-screen and paste status live.</li>
          <li>Leaving the screen (another tab or app, clicking outside the window, or leaving full screen) shows <b>warning 1</b>; the candidate resumes.</li>
          <li>The second time shows the <b>final warning</b>; the candidate resumes once more.</li>
          <li>The <b>third time</b> the interview ends automatically and the candidate is disconnected. Reloading doesn't reset the count. You can choose stricter or looser limits.</li>
        </ol>
        <p class="faint">A browser detects leaving the page, not a second device. Keep the camera on in your video call as well.</p>
      </div>
      <p class="faint" style="text-align:center;margin:24px 0 8px">Questions or feedback? <a href="mailto:contact@techinterviewroom.com">contact@techinterviewroom.com</a> · <a href="/hire/">Hiring? Post a job</a> · <a href="/privacy/">Privacy</a></p>
    </main>`;
  $('#join-go').onclick = () => {
    const v = $('#join-link').value.trim();
    const id = /#join=([\w-]+)/.exec(v)?.[1] || (/^ipx-\w+$/.test(v) ? v : null);
    if (!id) return toast('That does not look like an invite link.');
    location.hash = '#join=' + id;
  };
}

route();
