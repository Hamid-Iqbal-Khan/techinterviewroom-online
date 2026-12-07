// Video and audio for the live room: camera access, the call between the two browsers (PeerJS media call over
// WebRTC), a video panel, and face-presence monitoring of the candidate's own camera (face-api TinyFaceDetector,
// run locally in the candidate's browser; only "face visible / not visible / several faces" is sent).

const VIDEO = { width: { ideal: 960 }, height: { ideal: 540 }, facingMode: 'user' };

/** Asks for camera and microphone (or the microphone alone with video: false); falls back to camera only. */
export async function acquire({ audio = true, video = true } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, error: 'This browser cannot use a camera or microphone (it needs HTTPS and a modern browser).' };
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ video: video ? VIDEO : false, audio }), error: null };
  } catch (e) {
    if (!video) {
      const name = e?.name || '';
      return { stream: null, error: name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in the address bar, then press "Turn microphone on".' : name === 'NotFoundError' ? 'No microphone was found.' : `Could not start the microphone (${name || e}).` };
    }
    if (audio) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO, audio: false });
        return { stream, error: null, noMic: true };
      } catch { /* report the original error below */ }
    }
    const name = e?.name || '';
    const error =
      name === 'NotAllowedError' ? 'Camera access was blocked. Click the camera icon in the address bar, allow the camera and microphone, then try again.'
        : name === 'NotFoundError' ? 'No camera was found. Connect a webcam and try again.'
          : name === 'NotReadableError' ? 'Your camera is busy in another app (Teams, Zoom…) and this computer does not let two apps share it. Turn your camera off in that app, then try again: the interviewer will still see you here.'
            : `Could not start the camera (${name || e}).`;
    return { stream: null, error };
  }
}

/** Asks the candidate to share their entire screen and checks that they did (not a window or a tab). */
export async function acquireScreen() {
  if (!navigator.mediaDevices?.getDisplayMedia) return { stream: null, error: 'This browser cannot share the screen. Use Chrome, Edge or Firefox on a computer.' };
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'monitor', frameRate: { ideal: 8, max: 15 } }, audio: false,
      monitorTypeSurfaces: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude',
    });
    const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
    if (surface && surface !== 'monitor') {
      stream.getTracks().forEach(t => t.stop());
      return { stream: null, error: 'Please choose "Entire screen", not a window or a tab.' };
    }
    return { stream, error: null };
  } catch (e) {
    return { stream: null, error: e?.name === 'NotAllowedError' ? 'Screen sharing was cancelled. It is required for this interview.' : `Could not share the screen (${e?.name || e}).` };
  }
}

export const videoTrack = s => s?.getVideoTracks()[0] || null;
export const audioTrack = s => s?.getAudioTracks()[0] || null;
export const cameraLive = s => {
  const t = videoTrack(s);
  return !!t && t.readyState === 'live' && t.enabled && !t.muted;
};

export function attach(video, stream, { muted = false } = {}) {
  if (!video) return;
  video.muted = muted;
  if (video.srcObject !== stream) video.srcObject = stream || null;
  if (stream) video.play().catch(() => {
    // Autoplay with sound needs a click first: show a one-tap fallback
    const tile = video.closest('.v-tile');
    if (tile && !tile.querySelector('.v-tap')) {
      const b = document.createElement('button');
      b.className = 'v-tap';
      b.textContent = '🔊 Tap to play video and sound';
      b.onclick = () => { video.play().catch(() => {}); b.remove(); };
      tile.appendChild(b);
    }
  });
}

/** Swaps the tracks a running call sends, without renegotiating (after the camera is re-acquired). */
export function replaceTracks(call, stream) {
  const pc = call?.peerConnection;
  if (!pc || !stream) return;
  for (const sender of pc.getSenders()) {
    const next = stream.getTracks().find(t => t.kind === sender.track?.kind);
    if (next) sender.replaceTrack(next).catch(() => {});
  }
}

/**
 * The video panel: a large remote tile, a small self-view, and controls.
 * opts: { remoteLabel, selfLabel, canToggleCamera, canToggleMic }
 */
export function videoPanelHtml({ remoteLabel, selfLabel = 'You', canToggleCamera, canToggleMic, note = '', selfView = true, cameraLabel = true }) {
  return `
    <div class="video-panel">
      <div class="v-tile v-remote">
        <video id="v-remote" autoplay playsinline></video>
        <div class="v-overlay" id="v-remote-ov"><div class="v-avatar">👤</div><div id="v-remote-msg">Waiting for video…</div></div>
        <span class="v-name">${remoteLabel}</span>
        <span class="v-badges" id="v-badges"></span>
        ${selfView ? `<div class="v-tile v-self">
          <video id="v-local" autoplay playsinline muted></video>
          <div class="v-overlay small" id="v-local-ov"><div id="v-local-msg">Camera off</div></div>
          <span class="v-name small">${selfLabel}</span>
        </div>` : ''}
      </div>
      <div class="v-controls">
        ${canToggleCamera ? '<button class="v-btn" id="v-cam" aria-pressed="true">📷 Camera on</button>' : cameraLabel ? '<span class="v-lock">📷 Camera stays on</span>' : ''}
        ${canToggleMic ? '<button class="v-btn" id="v-mic" aria-pressed="true">🎙 Mic on</button>' : ''}
        <button class="v-btn hidden" id="v-retry">Turn camera on</button>
        <span class="faint" id="v-note">${note}</span>
      </div>
    </div>`;
}

export function setOverlay(which, message) {
  const ov = document.getElementById(`v-${which}-ov`);
  const msg = document.getElementById(`v-${which}-msg`);
  if (!ov) return;
  ov.classList.toggle('hidden', !message);
  if (msg && message) msg.textContent = message;
}

// ---------------------------------------------------------------- face presence
let faceApiLoading = null;
function loadFaceApi() {
  faceApiLoading ||= new Promise((resolve, reject) => {
    if (window.faceapi) return resolve(window.faceapi);
    const s = document.createElement('script');
    s.src = new URL('./vendor/face-api/face-api.js', import.meta.url).href;
    s.onload = () => resolve(window.faceapi);
    s.onerror = () => reject(new Error('face-api failed to load'));
    document.head.appendChild(s);
  }).then(async faceapi => {
    await faceapi.nets.tinyFaceDetector.loadFromUri(new URL('./vendor/face-api/', import.meta.url).href);
    return faceapi;
  });
  return faceApiLoading;
}

/**
 * Watches a video element and reports 'ok' (one face), 'none' or 'multiple' once a state has held for a few
 * seconds (so a glance away or a bad frame does not raise an alert), or 'unavailable' if detection cannot run.
 */
export function monitorFace(video, onState, { everyMs = 1500, confirmSamples = 3 } = {}) {
  let stopped = false;
  let current = null;
  let candidate = null;
  let streak = 0;
  let timer = 0;
  loadFaceApi()
    .then(faceapi => {
      const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.3 });
      const tick = async () => {
        if (stopped) return;
        try {
          if (video.readyState >= 2 && video.videoWidth) {
            const faces = await faceapi.detectAllFaces(video, options);
            const state = faces.length === 0 ? 'none' : faces.length === 1 ? 'ok' : 'multiple';
            streak = state === candidate ? streak + 1 : 1;
            candidate = state;
            if (state !== current && streak >= confirmSamples) {
              current = state;
              onState(state, faces.length);
            }
          }
        } catch { /* a dropped frame: try again next tick */ }
        timer = setTimeout(tick, everyMs);
      };
      tick();
    })
    .catch(() => onState('unavailable', 0));
  return () => { stopped = true; clearTimeout(timer); };
}

/**
 * What this device and browser can do. Phones and tablets cannot share their screen from a browser, and
 * iPhone Safari cannot put a web page in full screen; the room adapts instead of refusing them.
 */
export function deviceInfo() {
  const ua = navigator.userAgent || '';
  const iPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const iPhone = /iPhone|iPod/.test(ua);
  const android = /Android/.test(ua);
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const phone = iPhone || (android && /Mobile/.test(ua)) || (navigator.userAgentData?.mobile && !iPad);
  const tablet = !phone && (iPad || android || (coarse && navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) >= 600));
  const kind = phone ? 'phone' : tablet ? 'tablet' : 'computer';
  const os = iPhone ? 'iPhone' : iPad ? 'iPad' : android ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /EdgA?\/|EdgiOS/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\/|OPT\//.test(ua) ? 'Opera'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'a browser';
  const el = document.documentElement;
  return {
    kind, os, browser,
    label: `${os ? os + ' ' : ''}${kind === 'computer' ? 'computer' : kind} · ${browser}`.replace('iPhone phone', 'iPhone').replace('iPad tablet', 'iPad'),
    touch: coarse || navigator.maxTouchPoints > 0,
    canShareScreen: kind === 'computer' && !!navigator.mediaDevices?.getDisplayMedia,
    canFullscreen: !iPhone && !!(el.requestFullscreen || el.webkitRequestFullscreen),
    webrtc: typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    // Links opened inside social apps use a cut-down browser that often has no camera or WebRTC
    inApp: /FBAN|FBAV|Instagram|Line\/|LinkedInApp|Snapchat|MicroMessenger|; wv\)/.test(ua),
  };
}
