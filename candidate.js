// Candidate side: lobby with the rules, then the workspace (question, code editor with Run, whiteboard, notes).
//
// Screen rules: leaving the interview screen (another tab or app, clicking outside the window, leaving full
// screen) counts as one exit. With the default of 2 warnings: exit 1 → warning, resume; exit 2 → final
// warning, resume; exit 3 → the interview ends and the candidate is disconnected. The count survives reloads.
import { byId, CODING_LANGUAGES, LANGUAGES } from './languages.js';
import { outputToText, runCode } from './runner.js';
import {
  $, $$, app, closeModal, debounce, duration, editor, esc, modal, now, panelLayout, peerOptions, randomId, requirePeer, store,
  tabs, toast, topbar, warningsText,
} from './util.js';
import { acquire, acquireScreen, attach, audioTrack, cameraLive, deviceInfo, monitorFace, replaceTracks, videoTrack } from './media.js';
import { templateOf } from './project-templates.js';
import { RoomPeer } from './signal.js';
import { analyzeSpring, cloneFiles, MAX_PROJECT_BYTES, previewPane, ProjectEditor, projectSize, springReportHtml } from './project.js';
import { Whiteboard } from './whiteboard.js';

export function candidateRoom(roomId) {
  if (!requirePeer()) return;
  const key = 'ipx:cand:' + roomId;
  // sessionStorage survives reloads of this tab; the localStorage copy survives closing it
  const me = store.get(key, sessionStorage) || store.get(key) || { key: randomId(), name: '', violations: 0, terminated: false, ended: false, started: false, answers: {}, langs: {}, notes: '' };
  me.langs ||= {};
  me.projects ||= {};
  const save = debounce(() => { store.set(key, me, sessionStorage); store.set(key, { ...me, answers: {}, notes: '', projects: {} }); }, 200);
  const saveNow = () => { store.set(key, me, sessionStorage); store.set(key, { ...me, answers: {}, notes: '', projects: {} }); };
  saveNow();
  let peer = null;
  let conn = null;
  let rules = { warnings: 2, fullscreen: true, blockPaste: true, language: 'java', allowSwitch: true };
  let title = 'Interview';
  let current = null;
  let cm = null;
  let board = null;
  let boardItems = [];
  let setTab = null;
  let proj = null;
  let preview = null;
  let armed = false;
  let lastViolation = 0;
  let wasFullscreen = false;
  let resumed = false;
  let running = false;
  // ---- video: the candidate's camera must stay on; only the microphone can be muted
  let stream = null;
  let call = null;
  let micOn = true;
  let stopFace = null;
  let camWatch = 0;
  let camOffReported = false;
  let screenStream = null;
  let screenCall = null;
  let screenOffReported = false;
  // Rules pause while the browser's own camera or screen picker is open (those dialogs take focus)
  let pausedUntil = 0;
  const pauseGuards = (ms = 1500) => (pausedUntil = Math.max(pausedUntil, now() + ms));
  const external = () => rules.video === 'external';
  const messages = [];
  const send = msg => conn?.open && conn.send(msg);
  const dev = deviceInfo();
  const fsSupported = dev.canFullscreen;
  // Screen sharing is only possible from a computer; on phones and tablets the rule is skipped (the interviewer is told)
  const needScreen = () => !!rules.screenShare && dev.canShareScreen;
  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const enterFullscreen = async () => {
    if (!rules.fullscreen || !fsSupported) return;
    try { await (document.documentElement.requestFullscreen?.() ?? document.documentElement.webkitRequestFullscreen?.()); } catch { /* refused: other guards still apply */ }
  };
  const exitFullscreen = () => { try { if (isFullscreen()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch { /* ignore */ } };

  const NO_CAMERA = 'no camera is connected yet; the interview is paused until the candidate turns one on';
  const deviceSummary = () => ({ label: dev.label, kind: dev.kind, canShareScreen: dev.canShareScreen, canFullscreen: dev.canFullscreen, camera: cameraLive(stream) });
  const screen = (icon, heading, body) => {
    app().innerHTML = topbar(`<span class="pill dark">${esc(title)}</span>`) + `<div class="center-screen"><div class="card narrow" style="text-align:center">
      <div style="font-size:48px">${icon}</div><h1 style="font-size:26px">${heading}</h1><p class="muted">${body}</p></div></div>`;
  };
  const showTerminated = reason => screen('⛔', 'Your interview has ended', `You left the interview screen more times than allowed${reason ? ` (last time: ${esc(reason)})` : ''}. The interviewer has been notified. Please contact them if you think this is a mistake.`);
  const showEnded = () => screen('🏁', 'The interview is over', 'Thank you for your time. The interviewer will be in touch about next steps. You can close this tab.');

  if (me.terminated) return showTerminated(me.terminatedReason);
  if (me.ended) return showEnded();
  if (!dev.webrtc) {
    screen('🧭', 'Open this link in your browser', `This ${dev.inApp ? 'in-app browser (opened from another app)' : 'browser'} can't use the camera or connect to the interview. Open the link in <b>Chrome</b>, <b>Safari</b>, <b>Edge</b>, <b>Firefox</b> or <b>Samsung Internet</b> on any phone, tablet or computer.
      <br/><br/><button class="btn primary" id="c-copylink">Copy the link</button>`);
    $('#c-copylink').onclick = () => navigator.clipboard?.writeText(location.href).then(() => toast('Link copied. Paste it into your browser.'), () => toast(location.href));
    return;
  }

  // ---- connection: three steps, each with a time limit and a plain reason when it fails
  //   1. reach the connection server (PeerJS broker)  2. find the interviewer's room  3. open the direct link
  const ownsRoom = !!store.get('ipx:host:' + roomId);
  let attempts = 0;
  let connTimer = 0;
  let stepTimer = 0;
  let lastProblem = '';
  let restarting = false;
  const waiting = (icon, heading, body, problem = '') => {
    if (me.started && conn?.open) return;
    lastProblem = problem;
    if (me.started) { setConn(heading, 'warn'); return; }
    screen(icon, heading, `${body}${problem ? `<br/><br/><b>Still not working?</b> ${problem}` : ''}
      <br/><br/><span class="faint" id="c-attempt">${attempts ? `Attempt ${attempts} · retrying automatically` : ''}</span>
      <br/><button class="btn" id="c-retry" style="margin-top:10px">Try again now</button>`);
    const b = $('#c-retry');
    if (b) b.onclick = () => { attempts = 0; restart(); };
  };
  const OWN_ROOM = 'This browser created this room. Keep the interviewer tab open and open the candidate link in a <b>different tab, browser or device</b>; opening it in the interviewer tab closes the room.';
  function restart() {
    clearTimeout(connTimer);
    clearTimeout(stepTimer);
    try { peer?.destroy(); } catch { /* already gone */ }
    connect();
  }
  function connect() {
    waiting('🔌', 'Connecting to your interviewer…', 'Reaching the connection servers. This takes a second; keep this tab open.');
    peer = new RoomPeer(null, { ...peerOptions(), room: roomId });
    clearTimeout(stepTimer);
    stepTimer = setTimeout(() => {
      if (!peer.open) waiting('📡', 'Cannot reach any connection server', 'None of the servers that introduce the two browsers answered. This page keeps trying all of them.',
        'This network may be blocking them (common on company laptops and office Wi-Fi). Try a personal device, home Wi-Fi or a phone hotspot, and turn off any VPN or ad blocker for this site.');
    }, 12_000);
    peer.on('open', () => { clearTimeout(stepTimer); openConn(); });
    peer.on('error', err => {
      if (err.type === 'peer-unavailable') {
        attempts++;
        waiting('🕓', 'The interview room is not open yet', 'Your interviewer\'s room is not online right now. It is online only while the interviewer keeps the room\'s tab open. This page keeps trying every few seconds.',
          ownsRoom ? OWN_ROOM : 'Ask your interviewer to open the room (Live → their room) and keep that tab open, and check that the link is complete (it ends with #join=…).');
        setTimeout(openConn, 4000);
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        waiting('📡', 'Cannot reach the connection server', 'The connection to the server that introduces the two browsers dropped. Retrying…',
          'Check your internet connection, or turn off a VPN, firewall or ad blocker that may block peerjs.com.');
        if (!restarting) { restarting = true; setTimeout(() => { restarting = false; restart(); }, 5000); }
      } else if (err.type === 'browser-incompatible') {
        screen('🧭', 'This browser cannot join', 'Please open the link in the latest Chrome, Edge, Firefox or Safari.');
      }
    });
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 2000); });
  }
  function openConn() {
    if (me.terminated || me.ended || !peer || peer.destroyed || !peer.open) return;
    if (!me.started) waiting('🤝', 'Connecting to your interviewer…', 'Found the connection server; opening a direct link to your interviewer\'s room.', lastProblem);
    const c = peer.connect(roomId, { reliable: true });
    // The room answers within a second or two; no answer means it is offline or the networks cannot reach each other
    clearTimeout(connTimer);
    connTimer = setTimeout(() => {
      if (c.open) return;
      attempts++;
      try { c.close(); } catch { /* ignore */ }
      waiting('🧱', 'Cannot reach the interviewer yet', 'The room did not answer. This page keeps trying.',
        ownsRoom ? OWN_ROOM : attempts >= 2
          ? 'If the interviewer has the room open, a firewall or mobile network may be blocking direct connections: try another network (home Wi-Fi or a phone hotspot), turn off VPN, or use a different browser. Tell your interviewer what this page says.'
          : '');
      setTimeout(openConn, 3000);
    }, 15_000);
    c.on('open', () => {
      clearTimeout(connTimer);
      attempts = 0;
      lastProblem = '';
      conn = c;
      setConn('Connected', 'ok');
      c.send({ t: 'knock', key: me.key });
      if (me.started) {
        c.send({ t: 'hello', key: me.key, name: me.name, violations: me.violations, device: deviceSummary() });
        if (resumed) { c.send({ t: 'event', text: 'Candidate reloaded the page', level: 'warn' }); resumed = false; }
      }
    });
    c.on('data', handle);
    c.on('close', () => {
      if (c !== conn) return;
      conn = null;
      if (me.terminated || me.ended) return;
      setConn('Reconnecting…', 'warn');
      setTimeout(openConn, 3000);
    });
  }
  function setConn(text, cls) {
    const el = $('#c-conn');
    if (el) { el.className = 'pill ' + cls; el.innerHTML = `<span class="dot ${cls === 'ok' ? 'live' : ''}"></span>${esc(text)}`; }
  }
  function handle(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'reject':
        conn?.close();
        peer?.destroy();
        return screen('🚫', 'You cannot join this room', esc(msg.reason || 'The room is not available.'));
      case 'lobby':
        rules = { ...rules, ...msg.rules };
        title = msg.title || title;
        if (!me.started) lobby(msg.name);
        return;
      case 'welcome':
        startCall();
        rules = { ...rules, ...msg.rules };
        me.violations = Math.max(me.violations, msg.violations || 0);
        save();
        boardItems = Array.isArray(msg.whiteboard) ? msg.whiteboard : [];
        if (board) board.apply({ op: 'sync', items: boardItems });
        renderIntegrity();
        return;
      case 'question':
        current = msg;
        if (msg.lang && !me.langs[msg.index]) me.langs[msg.index] = msg.lang;
        renderQuestion(true);
        return;
      case 'media':
        // The interviewer is voice only; nothing to show
        return;
      case 'recall':
        startCall();
        return;
      case 'wb':
        if (!msg.op) return;
        applyBoardItems(msg.op);
        if (board) board.apply(msg.op);
        return;
      case 'message':
        messages.push({ at: now(), text: String(msg.text).slice(0, 500) });
        renderMessages();
        toast(`Interviewer: ${String(msg.text).slice(0, 160)}`, 6000);
        return;
      case 'end':
        stopMedia();
        if (msg.terminated) { me.terminated = true; saveNow(); disarm(); return showTerminated(me.terminatedReason); }
        me.ended = true;
        saveNow();
        disarm();
        closeModal();
        exitFullscreen();
        return showEnded();
    }
  }
  function applyBoardItems(op) {
    if (op.op === 'add') boardItems.push(op.item);
    else if (op.op === 'remove') boardItems = boardItems.filter(i => !op.ids.includes(i.id));
    else if (op.op === 'update') boardItems = boardItems.map(i => (i.id === op.item.id ? op.item : i));
    else if (op.op === 'clear') boardItems = [];
    else if (op.op === 'sync') boardItems = op.items;
  }

  // ---- lobby
  async function ensureCamera(force = false) {
    if (!force && cameraLive(stream)) return { ok: true };
    pauseGuards(60_000);
    // On Teams / Zoom / Meet the sound goes through that app, so this room only needs the camera
    const r = await acquire({ audio: !external() });
    pausedUntil = 0;
    pauseGuards();
    if (!r.stream) {
      // No camera: keep (or get) the microphone so the two of you can still talk while the camera is sorted out
      if (!external() && !audioTrack(stream)) {
        const mic = await acquire({ video: false });
        if (mic.stream) { stream = mic.stream; const a = audioTrack(stream); if (a) a.enabled = micOn; }
      }
      return { ok: false, error: r.error };
    }
    const hadVideo = !!videoTrack(stream);
    stream?.getTracks().forEach(t => t.stop());
    stream = r.stream;
    r.addedVideo = !hadVideo;
    const a = audioTrack(stream);
    if (a) a.enabled = micOn;
    videoTrack(stream)?.addEventListener('ended', () => cameraOff('the camera was disconnected or camera permission was removed'));
    return { ok: true, noMic: r.noMic, addedVideo: r.addedVideo };
  }
  async function ensureScreen() {
    if (screenStream && videoTrack(screenStream)?.readyState === 'live') return { ok: true };
    pauseGuards(120_000);
    const r = await acquireScreen();
    pausedUntil = 0;
    pauseGuards(2500);
    if (!r.stream) return { ok: false, error: r.error };
    screenStream = r.stream;
    videoTrack(screenStream).addEventListener('ended', () => screenOff());
    return { ok: true };
  }
  function startScreenCall() {
    if (!needScreen() || !screenStream || !peer || !conn?.open || me.terminated || me.ended) return;
    screenCall?.close();
    screenCall = peer.call(roomId, screenStream, { metadata: { kind: 'screen' } });
    send({ t: 'screen', on: true });
  }
  function screenOff() {
    if (!me.started || me.terminated || me.ended || !needScreen()) return;
    if (!screenOffReported) { screenOffReported = true; send({ t: 'screen', on: false }); }
    if ($('#modal-root .modal')) return;
    const m = modal(`<div class="big-icon">🖥</div><h2>Screen sharing stopped</h2>
      <p>This interview requires sharing your <b>entire screen</b>. Share it again to continue; the interviewer has been notified.</p>
      <p class="banner bad hidden" id="m-scrorr" style="text-align:left"></p>
      <button class="btn primary big" id="m-scr">Share entire screen</button>`, 'bad');
    $('#m-scr', m).onclick = async () => {
      const r = await ensureScreen();
      if (!r.ok) { $('#m-scrorr', m).textContent = r.error; $('#m-scrorr', m).classList.remove('hidden'); return; }
      screenOffReported = false;
      startScreenCall();
      closeModal();
      await enterFullscreen();
    };
  }
  function startCall() {
    if (!stream || !stream.getTracks().length || !peer || !conn?.open || me.terminated || me.ended) return;
    startScreenCall();
    call?.close();
    const c = peer.call(roomId, stream, { metadata: { kind: 'camera' } });
    call = c;
    // Only the interviewer's voice is played: their camera is never sent, and the candidate sees no video at all
    c.on('stream', remote => playVoice(remote));
    send(cameraLive(stream) ? { t: 'camera', on: true } : { t: 'camera', on: false, reason: videoTrack(stream) ? 'the camera stopped sending video' : NO_CAMERA });
  }
  function stopMedia() {
    stopFace?.();
    clearInterval(camWatch);
    call?.close();
    screenCall?.close();
    stream?.getTracks().forEach(t => t.stop());
    screenStream?.getTracks().forEach(t => t.stop());
  }
  /** Pauses the interview (work hidden) until a camera is on; turns it on by itself as soon as one is available. */
  function cameraOff(reason) {
    if (!me.started || me.terminated || me.ended || $('#modal-root .cam-gate')) return;
    if ($('#modal-root .modal')) { setTimeout(() => cameraOff(reason), 1500); return; }
    const never = !videoTrack(stream);
    if (!camOffReported) {
      camOffReported = true;
      send({ t: 'camera', on: false, reason: never ? NO_CAMERA : reason });
    }
    const m = modal(`<div class="big-icon">📷</div><h2>${never ? 'Connect your camera to continue' : 'Your camera is off'}</h2>
      <p>${never
        ? 'This interview needs your camera. Your interview has started and is paused until the camera is on; the interviewer can see that you are connecting it and can still talk to you.'
        : 'This interview requires your camera for its whole length. Turn it back on to continue; the interviewer has been notified.'}</p>
      <ul class="cam-tips">
        <li>Allow the camera when the browser asks (or use the camera icon in the address bar).</li>
        <li>Plug in a USB / external camera if this computer has none: it turns on automatically.</li>
        <li>Close other apps that use the camera (Teams, Zoom, Meet).</li>
      </ul>
      <p class="banner bad hidden" id="m-camerr" style="text-align:left"></p>
      <button class="btn primary big" id="m-cam">${never ? 'Turn on camera' : 'Turn camera back on'}</button>
      <p class="faint" id="m-camauto" style="margin-top:10px">Waiting for a camera… this screen closes by itself when one is on.</p>`, 'bad cam-gate');
    let trying = false;
    const done = async () => {
      attach($('#v-local'), stream, { muted: true });
      startCall();
      camOffReported = false;
      send({ t: 'camera', on: true });
      stopAuto();
      if ($('#modal-root .cam-gate')) closeModal();
      if (!isFullscreen()) setTimeout(fsGate, 300);
      toast('Camera on. You can continue.');
    };
    const tryCamera = async (manual = false) => {
      if (trying || !$('#modal-root .cam-gate')) return;
      trying = true;
      const r = await ensureCamera(true);
      trying = false;
      if (r.ok) return done();
      if (manual) { $('#m-camerr', m).textContent = r.error; $('#m-camerr', m).classList.remove('hidden'); }
    };
    $('#m-cam', m).onclick = async () => { await tryCamera(true); if (cameraLive(stream)) await enterFullscreen(); };
    // Automatic: a camera being plugged in, permission being granted, or a camera showing up in the device list
    const md = navigator.mediaDevices;
    const onDevice = () => tryCamera();
    md?.addEventListener?.('devicechange', onDevice);
    let perm = null;
    navigator.permissions?.query({ name: 'camera' }).then(p => { perm = p; p.onchange = () => { if (p.state === 'granted') tryCamera(); }; if (p.state === 'granted') tryCamera(); }).catch(() => {});
    let seen = -1;
    const poll = setInterval(async () => {
      if (!$('#modal-root .cam-gate')) return stopAuto();
      const list = await md?.enumerateDevices?.().catch(() => []) || [];
      const cams = list.filter(d => d.kind === 'videoinput').length;
      if (seen >= 0 && cams > seen) tryCamera();
      if (perm?.state === 'granted' && cams) tryCamera();
      seen = cams;
    }, 3000);
    function stopAuto() { clearInterval(poll); md?.removeEventListener?.('devicechange', onDevice); if (perm) perm.onchange = null; }
  }
  function renderMic() {
    const b = $('#v-mic');
    if (!b) return;
    b.textContent = micOn ? '🎙 Mic on' : '🔇 Mic off';
    b.classList.toggle('off', !micOn);
    b.setAttribute('aria-pressed', String(micOn));
  }
  function playVoice(remote) {
    const el = $('#c-voice');
    if (!el) return;
    el.srcObject = remote;
    el.play().catch(() => {
      // Autoplay with sound can need one more click
      const b = $('#c-voicebtn');
      if (!b) return;
      b.classList.remove('hidden');
      b.onclick = () => { el.play().catch(() => {}); b.classList.add('hidden'); };
    });
  }
  function startVideoPanel() {
    // The candidate's own camera feeds face detection and the interviewer's view only; it is never shown here
    attach($('#v-local'), stream, { muted: true });
    renderMic();
    if ($('#v-mic')) $('#v-mic').onclick = () => {
      micOn = !micOn;
      const a = audioTrack(stream);
      if (a) a.enabled = micOn;
      renderMic();
      send({ t: 'mic', on: micOn });
    };
    clearInterval(camWatch);
    camWatch = setInterval(() => {
      if (!cameraLive(stream)) cameraOff('the camera stopped sending video');
      else if (needScreen() && videoTrack(screenStream)?.readyState !== 'live') screenOff();
    }, 2000);
    stopFace?.();
    stopFace = monitorFace($('#v-local'), (state, count) => {
      send({ t: 'face', state, count });
      const el = $('#c-facewarn');
      if (!el) return;
      el.classList.toggle('hidden', state !== 'none' && state !== 'multiple');
      el.textContent = state === 'none' ? "We can't see your face. Please stay in front of the camera." : 'More than one face is visible. Only you should be on camera.';
    });
  }

  function lobby(suggestedName) {
    app().innerHTML = topbar(`<span id="c-conn" class="pill ok"><span class="dot live"></span>Connected</span>`) + `
      <main class="page narrow">
        <div class="eyebrow">You're invited</div>
        <h1>${esc(title)}</h1>
        <p class="lead">Your interviewer sends the questions here. You answer in the editor (${CODING_LANGUAGES.length} languages, with Run for Python, JavaScript and SQL), in a project (Spring Boot, React, Vue or HTML/CSS/JS), on the whiteboard or in notes. They see your work as you type.</p>
        <div class="card stack">
          <label class="field">Your full name<input id="c-name" class="input" value="${esc(me.name || suggestedName || '')}" placeholder="Your name" autocomplete="name" /></label>
          <div class="banner warn">Screen rules for this interview</div>
          <ul class="rules">
            ${rules.fullscreen && fsSupported ? '<li>The interview runs in <b>full screen</b>. Leaving full screen counts as leaving the screen.</li>' : ''}
            <li>Do not switch to another tab, window or app, and do not click outside this window.</li>
            <li><b>${esc(warningsText(rules.warnings))}</b> The interview then closes and you are disconnected.</li>
            ${rules.blockPaste ? '<li>Pasting into the editor and notes is disabled. Type your answers.</li>' : ''}
            <li>Reloading the page does not reset your warnings. Everything is reported to the interviewer.</li>
          </ul>
          ${rules.screenShare && !dev.canShareScreen ? `<div class="banner info">You're on a ${esc(dev.kind)} (${esc(dev.label)}). Screen sharing isn't possible from a ${esc(dev.kind)} browser, so this step is skipped; the interviewer is told. Everything else works the same.</div>` : ''}
          ${!fsSupported && rules.fullscreen ? `<div class="banner info">This browser (${esc(dev.label)}) can't put a web page in full screen. Keep this page open and don't switch apps or tabs: that still counts as leaving the screen.</div>` : ''}
          <div class="lobby-cam">
            <div class="v-tile lobby-preview"><video id="c-preview" autoplay playsinline muted></video>
              <div class="v-overlay" id="v-prev-ov"><div class="v-avatar">📷</div><div id="v-prev-msg">Camera off</div></div></div>
            <div>
              <b>${external() ? 'Camera' : 'Camera and microphone'}</b>
              <p class="faint" style="margin:4px 0 10px">${external()
                ? 'Stay on your Teams / Zoom / Meet call for sound. This page also sends your camera to the interviewer. It stays on for the whole interview.'
                : 'The interviewer sees and hears you; you hear the interviewer. Your camera stays on for the whole interview but is not shown on your screen, so you only see your work. You can mute your microphone.'}</p>
              <button id="c-cam-on" class="btn">${external() ? 'Turn on camera' : 'Turn on camera and microphone'}</button>
              <p id="c-cam-err" class="banner bad hidden" style="margin-top:10px"></p>
            </div>
          </div>
          ${external() ? `<div class="banner info">On your Teams / Zoom / Meet call, <b>share your entire screen</b> (not a window) before you start, so the interviewer sees this page.</div>` : ''}
          ${needScreen() ? `<div class="lobby-step"><div><b>Share your entire screen with this room</b><p class="faint" style="margin:4px 0 0">The interviewer watches your whole screen live. Choose <b>Entire screen</b> in the browser's picker.</p></div>
            <button id="c-scr-on" class="btn">Share entire screen</button></div><p id="c-scr-err" class="banner bad hidden"></p>` : ''}
          <label class="check"><input id="c-agree" type="checkbox" /> <span>I understand the rules and I'm ready to start.</span></label>
          <button id="c-start" class="btn primary big" disabled>${rules.fullscreen && fsSupported ? 'Enter full screen and start' : 'Start the interview'}</button>
        </div>
      </main>`;
    const screenOk = () => !needScreen() || videoTrack(screenStream)?.readyState === 'live';
    // The camera is not required to press Start: without one, the interview starts paused until a camera is on
    const check = () => ($('#c-start').disabled = !$('#c-agree').checked || !$('#c-name').value.trim() || !screenOk());
    if (needScreen()) $('#c-scr-on').onclick = async () => {
      const r = await ensureScreen();
      $('#c-scr-err').classList.toggle('hidden', r.ok);
      if (!r.ok) $('#c-scr-err').textContent = r.error;
      else { $('#c-scr-on').textContent = '✓ Sharing entire screen'; $('#c-scr-on').disabled = true; }
      check();
    };
    $('#c-agree').onchange = check;
    $('#c-name').oninput = check;
    const camOn = async () => {
      $('#c-cam-on').disabled = true;
      const r = await ensureCamera();
      $('#c-cam-on').disabled = false;
      $('#c-cam-err').classList.toggle('hidden', r.ok);
      if (!r.ok) { $('#c-cam-err').textContent = `${r.error} You can still start: the interview pauses until your camera is on, and it turns on by itself once one is available.`; check(); return; }
      attach($('#c-preview'), stream, { muted: true });
      $('#v-prev-ov').classList.add('hidden');
      $('#c-cam-on').textContent = external() ? '✓ Camera on' : r.noMic ? '✓ Camera on (no microphone found)' : '✓ Camera and microphone on';
      $('#c-cam-on').disabled = true;
      check();
    };
    $('#c-cam-on').onclick = camOn;
    camOn();
    check();
    $('#c-start').onclick = async () => {
      if (needScreen() && videoTrack(screenStream)?.readyState !== 'live') return toast('Share your entire screen to start.');
      me.name = $('#c-name').value.trim().slice(0, 80);
      me.started = true;
      saveNow();
      await enterFullscreen();
      send({ t: 'hello', key: me.key, name: me.name, violations: me.violations, device: deviceSummary() });
      workspace();
    };
  }

  // ---- workspace
  function workspace() {
    app().innerHTML =
      topbar(`<span class="pill dark hide-sm">${esc(title)}</span><span id="c-deadline" class="pill hidden"></span><span id="c-integrity" class="pill"></span>
        <span class="pill neutral" title="Your camera stays on; only the interviewer sees it">● Camera on</span>
        ${external() ? '' : '<button class="btn small" id="v-mic" aria-pressed="true">🎙 Mic on</button><button class="btn small primary hidden" id="c-voicebtn">🔊 Play interviewer audio</button>'}
        <span id="c-conn" class="pill ok"><span class="dot live"></span>Connected</span>`) +
      `<main class="candidate-ws">
        <section class="panel scroll" id="c-left">
          <div class="panel-head"><span class="eyebrow" style="margin:0">Question</span><button class="btn small ghost" data-lay="q-hidden" data-on="Show" data-off="⟨ Hide" title="Hide the question to give the editor more room">⟨ Hide</button></div>
          <div id="c-facewarn" class="banner warn hidden" style="margin:0 0 8px"></div>
          <div class="eyebrow" id="c-qlabel" style="margin-top:14px">Waiting</div>
          <div class="question-title" id="c-qtitle">Your interviewer will send the first question in a moment.</div>
          <div class="prompt" id="c-prompt"></div>
          <div id="c-schema" class="hidden"><h3 style="margin-top:14px">Sample database</h3><pre class="schema" id="c-schematext"></pre></div>
          <div id="c-msgs" style="margin-top:18px"></div>
          <div style="margin-top:16px" class="row"><input id="c-reply" class="input" style="margin:0;flex:1" placeholder="Ask your interviewer a question" /><button id="c-replybtn" class="btn small">Send</button></div>
        </section>
        <section class="panel editor-wrap" id="c-right">
          <div class="tabbar"><button class="lay-btn show-when-q-hidden" data-lay="q-hidden" data-on="☰ Question" data-off="☰ Question" title="Show the question">☰ Question</button><button data-tab="code" class="on">&lt;/&gt; Code</button><button data-tab="project" id="c-projtab" class="hidden">📁 Project</button><button data-tab="board">✏️ Whiteboard</button><button data-tab="notes">📝 Notes</button>
            <span class="spacer"></span><button class="lay-btn" data-lay="q-hidden out-hidden" data-on="⤡ Exit focus" data-off="⤢ Focus on editor" title="Hide the question and the output">⤢ Focus on editor</button></div>
          <div data-pane="code" class="pane-fill">
            <div class="editor-head">
              <select id="c-lang" class="input" style="margin:0;width:auto;padding:6px 10px" aria-label="Language">${LANGUAGES.map(l => `<option value="${l.id}">${l.label}</option>`).join('')}</select>
              <button id="c-run" class="btn small primary" title="Run (Ctrl+Enter)">▶ Run</button>
              <span class="faint" id="c-runhint"></span>
              <span class="spacer"></span><span class="faint" id="c-count"></span>
              <button id="c-done" class="btn small" disabled>Done with this question</button>
            </div>
            <div id="c-editor" class="pane-fill"></div>
            <div class="console"><div class="console-head"><span>Output</span><span><button id="c-clear" class="btn small ghost">Clear</button> <button class="btn small ghost" data-lay="out-hidden" data-on="▴ Show" data-off="▾ Hide">▾ Hide</button></span></div><pre id="c-output" class="console-body">Run your code to see its output here.</pre></div>
          </div>
          <div data-pane="project" class="hidden pane-fill proj-pane">
            <div class="editor-head"><span class="pill neutral" id="c-projkind">Project</span><button id="c-projrun" class="btn small primary">▶ Run preview</button><span class="faint" id="c-projhint"></span>
              <span class="spacer"></span>
              <button class="btn small ghost" data-lay="out-hidden" data-on="▸ Show output" data-off="▾ Hide output">▾ Hide output</button>
              <button class="btn small ghost" data-lay="out-max" data-on="⤡ Restore" data-off="⤢ Expand output">⤢ Expand output</button>
              <button id="c-projdone" class="btn small">Done with this question</button></div>
            <div class="proj-split">
              <div id="c-proj" class="proj-host pane-fill"></div>
              <div id="c-projout" class="proj-out"><p class="faint" style="padding:12px">Press ▶ Run preview to see your page here.</p></div>
            </div>
          </div>
          <div data-pane="board" class="hidden pane-fill"><div class="board-host" id="c-board"></div></div>
          <div data-pane="notes" class="hidden pane-fill">
            <p class="faint" style="margin:0 0 8px">Scratch space for requirements, estimates or pseudo-code. Your interviewer can read it.</p>
            <textarea id="c-notes" class="input notes" placeholder="Your notes…">${esc(me.notes || '')}</textarea>
          </div>
        </section>
      </main>
      <video id="v-local" class="offscreen" autoplay playsinline muted aria-hidden="true"></video>
      <audio id="c-voice" autoplay></audio>`;
    panelLayout($('.candidate-ws'), 'ipx:layout:candidate', ['q-hidden', 'out-hidden', 'out-max'], {
      exclusive: [['out-hidden', 'out-max']],
      onChange: () => setTimeout(() => { cm?.refresh(); proj?.refresh(); }, 0),
    });
    cm = editor($('#c-editor'), {
      value: '', mode: 'text/plain', readOnly: 'nocursor',
      extraKeys: { Tab: c => c.replaceSelection('    '), 'Ctrl-Enter': () => run(), 'Cmd-Enter': () => run() },
    });
    setTab = tabs($('#c-right'), name => {
      if (name === 'board' && !board) {
        board = new Whiteboard($('#c-board'), { items: boardItems, onOp: op => { applyBoardItems(op); send({ t: 'wb', op }); } });
      }
      if (name === 'code') setTimeout(() => cm.refresh(), 0);
      if (name === 'project' && proj) setTimeout(() => proj.refresh(), 0);
    });
    $('#c-projrun').onclick = () => runProject();
    $('#c-projdone').onclick = () => {
      if (!current) return;
      sendProject(true);
      send({ t: 'done', index: current.index });
      toast('Marked as done. Your interviewer will send the next question.');
    };
    const guardPaste = (n, where) => {
      if (rules.blockPaste) {
        toast('Pasting is disabled in this interview.');
        send({ t: 'event', text: `Tried to paste ${n} characters into the ${where} (blocked)`, level: 'warn' });
        return false;
      }
      send({ t: 'event', text: `Pasted ${n} characters into the ${where}`, level: 'warn' });
      return true;
    };
    cm.on('beforeChange', (c, change) => {
      if ((change.origin === 'paste' || change.origin === 'drop') && !guardPaste(change.text.join('\n').length, 'editor')) change.cancel();
    });
    const syncAnswer = debounce(() => {
      if (!current) return;
      const { line, ch } = cm.getCursor(); // plain numbers: CodeMirror's Pos cannot be serialized
      send({ t: 'answer', index: current.index, text: cm.getValue(), lang: langOf(current.index), cursor: { line, ch } });
    }, 250);
    cm.on('changes', () => {
      if (!current) return;
      me.answers[current.index] = cm.getValue();
      $('#c-count').textContent = `${cm.getValue().length} chars`;
      save();
      syncAnswer();
    });
    $('#c-lang').onchange = e => switchLanguage(e.target.value);
    $('#c-run').onclick = () => run();
    $('#c-clear').onclick = () => ($('#c-output').textContent = '');
    $('#c-done').onclick = () => {
      if (!current) return;
      send({ t: 'answer', index: current.index, text: cm.getValue(), lang: langOf(current.index) });
      send({ t: 'done', index: current.index });
      toast('Marked as done. Your interviewer will send the next question.');
    };
    const notes = $('#c-notes');
    notes.addEventListener('paste', e => { if (!guardPaste((e.clipboardData?.getData('text') || '').length, 'notes')) e.preventDefault(); });
    notes.oninput = debounce(() => { me.notes = notes.value; save(); send({ t: 'notes', text: notes.value }); }, 400);
    $('#c-replybtn').onclick = () => {
      const text = $('#c-reply').value.trim();
      if (!text) return;
      send({ t: 'reply', text });
      messages.push({ at: now(), text, mine: true });
      renderMessages();
      $('#c-reply').value = '';
    };
    $('#c-reply').onkeydown = e => e.key === 'Enter' && $('#c-replybtn').click();
    renderIntegrity();
    if (current) renderQuestion(false);
    setInterval(renderDeadline, 1000);
    arm();
    // After a reload the camera starts again without a new prompt (permission is remembered)
    if (cameraLive(stream)) startVideoPanel();
    else ensureCamera().then(r => { startVideoPanel(); if (r.ok || audioTrack(stream)) startCall(); if (!r.ok) cameraOff('the camera could not start'); });
    // A page reload ends any screen share; ask for it again
    if (needScreen() && videoTrack(screenStream)?.readyState !== 'live') setTimeout(screenOff, 1500);
  }

  const fixedLang = () => current?.q.language || null;
  const langOf = i => (current?.index === i && current.q.language) || me.langs[i] || (current?.q.type === 'coding' ? rules.language : 'text');

  function switchLanguage(id) {
    if (!current) return;
    const prev = byId(langOf(current.index));
    const next = byId(id);
    const text = cm.getValue();
    me.langs[current.index] = next.id;
    // Replace the template only if the candidate has not written anything yet
    if (!text.trim() || text === prev.starter) cm.setValue(next.starter);
    applyLanguage();
    save();
    send({ t: 'answer', index: current.index, text: cm.getValue(), lang: next.id });
    send({ t: 'event', text: `Switched language to ${next.label}`, level: '' });
  }
  function applyLanguage() {
    const lang = byId(langOf(current.index));
    cm.setOption('mode', lang.mode);
    const sel = $('#c-lang');
    sel.value = lang.id;
    const locked = !!fixedLang() || current.q.type !== 'coding' || !rules.allowSwitch;
    sel.disabled = locked;
    sel.title = locked ? 'The interviewer fixed the language for this question' : 'Choose your language';
    $('#c-run').disabled = !lang.run || running;
    $('#c-runhint').textContent = lang.run ? 'Ctrl+Enter' : lang.id === 'text' ? '' : `Run is not available for ${lang.label}; explain your code instead`;
  }

  async function run() {
    if (!current || running) return;
    const lang = byId(langOf(current.index));
    if (!lang.run) return toast(`Running ${lang.label} is not available in the browser. Walk your interviewer through the code instead.`);
    running = true;
    $('#c-run').disabled = true;
    $('#c-run').textContent = '⏳ Running…';
    const out = [];
    const el = $('#c-output');
    el.classList.remove('err');
    el.textContent = '';
    const paint = () => (el.textContent = outputToText(out));
    const result = await runCode(lang.run, cm.getValue(), item => { if (item.kind !== 'info' || !out.length) out.push(item); paint(); });
    const final = out.filter(o => o.kind !== 'info');
    const text = outputToText(final) || '(no output)';
    el.textContent = `${text}\n\n${result.ok ? '✓' : '✗'} ${result.timedOut ? 'stopped' : result.ok ? 'finished' : 'error'} in ${result.ms} ms`;
    el.classList.toggle('err', !result.ok);
    send({ t: 'run', index: current.index, lang: lang.id, ok: result.ok, ms: result.ms, output: text.slice(0, 20_000) });
    running = false;
    $('#c-run').textContent = '▶ Run';
    applyLanguage();
  }

  // ---- project questions
  const sendProject = debounce((now_ = false) => {
    if (!current || current.q.type !== 'project' || !proj) return;
    send({ t: 'project', index: current.index, files: proj.files, active: proj.active });
  }, 400);
  function renderProject(isNew) {
    const q = current.q;
    const t = templateOf(q.template);
    $('#c-projtab').classList.toggle('hidden', q.type !== 'project');
    if (q.type !== 'project') return;
    if (!proj) {
      proj = new ProjectEditor($('#c-proj'), {
        onChange: (files, active) => {
          if (projectSize(files) > MAX_PROJECT_BYTES) toast('This project is getting very large; keep files short.');
          me.projects[current.index] = { files: cloneFiles(files), active };
          save();
          sendProject();
        },
        onSelect: () => { if (current) { me.projects[current.index] = { files: cloneFiles(proj.files), active: proj.active }; save(); sendProject(); } },
        onEvent: text => send({ t: 'event', text: `Project: ${text}` }),
      });
      const guard = (c, change) => {
        if ((change.origin === 'paste' || change.origin === 'drop') && rules.blockPaste) {
          change.cancel();
          toast('Pasting is disabled in this interview.');
          send({ t: 'event', text: `Tried to paste ${change.text.join('\n').length} characters into the project (blocked)`, level: 'warn' });
        }
      };
      proj.cm.on('beforeChange', guard);
    }
    const saved = me.projects[current.index] || current.project;
    if (isNew || !proj.files || !Object.keys(proj.files).length || proj.index !== current.index) {
      proj.index = current.index;
      proj.setFiles(saved?.files || t.files, saved?.active || t.open);
      if (preview) { $('#c-projout').innerHTML = '<p class="faint" style="padding:12px">Press ▶ Run preview to see your page here.</p>'; preview.destroy(); preview = null; }
    }
    $('#c-projkind').textContent = t.label;
    $('#c-projrun').textContent = t.kind === 'frontend' ? '▶ Run preview' : '✓ Check project';
    $('#c-projhint').textContent = t.kind === 'frontend' ? 'React, Vue and plain JS run here' : 'Checks structure and lists endpoints; the interviewer runs it with Maven';
    if (isNew) send({ t: 'project', index: current.index, files: proj.files, active: proj.active });
  }
  function runProject() {
    if (!current || current.q.type !== 'project' || !proj) return;
    const t = templateOf(current.q.template);
    if (t.kind === 'frontend') {
      if (!preview) preview = previewPane($('#c-projout'));
      preview.run(proj.files, t.id);
      setTimeout(() => {
        const errs = preview?.errors() || [];
        send({ t: 'event', text: errs.length ? `Ran the preview: ${errs.length} error${errs.length === 1 ? '' : 's'} (${errs[0].slice(2, 140)})` : 'Ran the preview without errors', level: errs.length ? 'warn' : '' });
      }, 2500);
    } else {
      const r = analyzeSpring(proj.files);
      $('#c-projout').innerHTML = springReportHtml(r);
      const errors = r.checks.filter(c => c.level === 'error').length;
      send({ t: 'event', text: `Checked the Spring Boot project: ${errors ? `${errors} problem${errors === 1 ? '' : 's'}` : 'no problems'}, ${r.endpoints.length} endpoint${r.endpoints.length === 1 ? '' : 's'}`, level: errors ? 'warn' : '' });
    }
  }

  function renderQuestion(isNew) {
    if (!cm) return;
    const q = current.q;
    const kind = q.type === 'project' ? `Project · ${templateOf(q.template).short}` : q.track === 'sql' ? 'SQL' : q.type === 'coding' ? 'Coding' : q.track === 'design' ? 'System design' : 'Answer in writing';
    $('#c-qlabel').textContent = `Question ${current.index + 1} of ${current.total} · ${kind}`;
    $('#c-qtitle').textContent = q.title;
    $('#c-prompt').textContent = q.prompt || '';
    $('#c-schema').classList.toggle('hidden', !q.schema);
    $('#c-schematext').textContent = q.schema || '';
    $('#c-done').disabled = false;
    cm.setOption('readOnly', false);
    const lang = byId(langOf(current.index));
    const text = me.answers[current.index] ?? current.answer ?? (q.type === 'coding' ? lang.starter : '');
    if (cm.getValue() !== text) cm.setValue(text || '');
    applyLanguage();
    renderDeadline();
    renderProject(isNew);
    if (isNew) {
      setTab(q.type === 'project' ? 'project' : q.track === 'design' ? 'board' : 'code');
      if (q.type === 'project') proj?.focus();
      else { cm.focus(); cm.setCursor(cm.lineCount(), 0); }
      toast(`New question: ${q.title.slice(0, 90)}`);
      send({ t: 'answer', index: current.index, text: cm.getValue(), lang: lang.id });
    }
  }
  function renderDeadline() {
    const el = $('#c-deadline');
    if (!el) return;
    const d = current?.deadline;
    el.classList.toggle('hidden', !d);
    if (!d) return;
    const left = d - now();
    el.className = 'pill ' + (left <= 0 ? 'bad' : left < 120_000 ? 'warn' : 'neutral');
    el.textContent = left > 0 ? `⏱ ${duration(left)} left` : "⏱ Time's up";
  }
  function renderMessages() {
    const el = $('#c-msgs');
    if (!el) return;
    el.innerHTML = messages.length
      ? `<h3>Messages</h3>` + messages.map(m => `<div class="banner ${m.mine ? 'ok' : 'info'}" style="margin-top:6px;font-weight:600">${m.mine ? 'You' : 'Interviewer'}: ${esc(m.text)}</div>`).join('')
      : '';
  }
  function renderIntegrity() {
    const el = $('#c-integrity');
    if (!el) return;
    const W = rules.warnings;
    el.className = 'pill ' + (me.violations === 0 ? 'ok' : me.violations < W ? 'warn' : 'bad');
    el.textContent = me.violations === 0 ? '🛡 Stay on this screen' : `⚠️ Warning ${me.violations} of ${W}`;
  }

  // ---- screen guards
  const status = () => send({ t: 'status', visible: document.visibilityState === 'visible', focused: document.hasFocus(), fullscreen: rules.fullscreen ? isFullscreen() : null });
  function violation(reason) {
    status();
    if (!armed || me.terminated || me.ended || now() < pausedUntil) return;
    const t = now();
    if (t - lastViolation < 2000) return; // blur + hidden + leaving full screen from one switch count once
    lastViolation = t;
    me.violations += 1;
    saveNow();
    const W = rules.warnings;
    const final = me.violations > W;
    send({ t: 'violation', count: me.violations, reason, final });
    renderIntegrity();
    if (final) return terminate(reason);
    const left = W - me.violations;
    const m = modal(`<div class="big-icon">${left === 0 ? '🛑' : '⚠️'}</div><h2>${left === 0 ? 'Final warning' : `Warning ${me.violations} of ${W}`}</h2>
      <p><b>${esc(reason)}.</b><br/>Leaving the interview screen is not allowed. ${left === 0
        ? '<b>If you leave the screen again, your interview ends immediately and you will be disconnected.</b>'
        : `You have ${left} warning${left === 1 ? '' : 's'} left before the interview ends.`}</p>
      <div class="warn-dots">${Array.from({ length: W + 1 }, (_, k) => `<span class="${k < me.violations ? 'used' : k === W ? 'last' : ''}"></span>`).join('')}</div>
      <button class="btn primary big" id="m-back">${rules.fullscreen && fsSupported ? 'Resume in full screen' : 'Resume the interview'}</button>`, left === 0 ? 'bad' : 'warn');
    $('#m-back', m).onclick = async () => { closeModal(); await enterFullscreen(); cm?.focus(); status(); send({ t: 'event', text: `Candidate resumed after warning ${me.violations}`, level: '' }); setTimeout(fsGate, 400); };
  }
  /** Covers the workspace until the candidate is back in full screen (after a reload, or if the browser refused). */
  function fsGate() {
    if (!armed || !rules.fullscreen || !fsSupported || isFullscreen() || me.terminated || me.ended) return;
    if ($('#modal-root .modal')) return; // a warning is showing; its button returns to full screen
    const m = modal(`<div class="big-icon">⛶</div><h2>Return to full screen</h2>
      <p>This interview runs in full screen. Your work is hidden until you return; the interviewer can see that you are not in full screen.</p>
      <button class="btn primary big" id="m-fs">Return to full screen</button>`, 'warn fs-gate');
    $('#m-fs', m).onclick = async () => {
      await enterFullscreen();
      if (isFullscreen()) { closeModal(); cm?.focus(); status(); }
    };
  }
  function terminate(reason) {
    me.terminated = true;
    me.terminatedReason = reason;
    saveNow();
    disarm();
    send({ t: 'event', text: "Interview ended automatically on the candidate's screen", level: 'bad' });
    stopMedia();
    closeModal();
    exitFullscreen();
    showTerminated(reason);
    setTimeout(() => { conn?.close(); peer?.destroy(); }, 800);
  }
  const onVisibility = () => (document.visibilityState === 'hidden' ? violation('You switched to another tab or minimized the browser') : status());
  const onBlur = () => setTimeout(() => {
    if (document.visibilityState === 'visible' && !document.hasFocus()) violation('You clicked outside the interview window or switched to another app');
  }, 300);
  const onFocus = () => status();
  const onFullscreen = () => {
    const fs = isFullscreen();
    if (wasFullscreen && !fs && rules.fullscreen) violation('You left full screen');
    wasFullscreen = fs;
    if (fs && $('#modal-root .fs-gate')) closeModal();
    if (!fs) setTimeout(fsGate, 300);
    status();
  };
  const block = e => e.preventDefault();
  const onCopy = () => send({ t: 'event', text: 'Copied text from the interview page', level: '' });
  const onUnload = e => { if (armed) { e.preventDefault(); e.returnValue = ''; } };
  function arm() {
    if (armed) return;
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('webkitfullscreenchange', onFullscreen);
    document.addEventListener('contextmenu', block);
    document.addEventListener('copy', onCopy);
    window.addEventListener('beforeunload', onUnload);
    // Give the browser a moment to finish entering full screen before the rules apply
    setTimeout(() => {
      armed = true;
      wasFullscreen = isFullscreen();
      if (rules.fullscreen && fsSupported && !wasFullscreen) send({ t: 'event', text: 'Candidate is not in full screen (the browser refused or the candidate cancelled)', level: 'warn' });
      fsGate();
      status();
    }, 1200);
  }
  function disarm() {
    armed = false;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('webkitfullscreenchange', onFullscreen);
    document.removeEventListener('contextmenu', block);
    document.removeEventListener('copy', onCopy);
    window.removeEventListener('beforeunload', onUnload);
  }

  if (me.started) {
    resumed = true;
    workspace();
  }
  connect();
}

export { $$ };
