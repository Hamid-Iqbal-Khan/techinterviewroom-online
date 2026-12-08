// Connection layer for the live room: direct WebRTC between the interviewer's and the candidate's browsers,
// introduced through SEVERAL public message relays at once (MQTT brokers and the PeerJS server). Every signalling
// message goes out on every relay that is up and is de-duplicated on arrival, so one relay being down, slow or
// blocked by a network no longer stops an interview. Messages are end-to-end encrypted with a key derived from
// the room id (which only the two sides know), and relay topics are hashes, so relays see neither.
//
// The API mirrors the parts of PeerJS the room uses: new RoomPeer(id, opts); peer.on('open'|'connection'|'call'|
// 'error'|'disconnected'); peer.connect(id) → data connection (send / on('open'|'data'|'close') / close / open);
// peer.call(id, stream, { metadata }) → media connection (on('stream'|'close') / answer / close / peerConnection).

const enc = new TextEncoder();
const dec = new TextDecoder();
const rid = (n = 12) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join('');
const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

class Emitter {
  constructor() { this._h = {}; }
  on(e, f) { (this._h[e] ||= []).push(f); return this; }
  off(e, f) { this._h[e] = (this._h[e] || []).filter(x => x !== f); }
  emit(e, ...a) { for (const f of this._h[e] || []) { try { f(...a); } catch (err) { console.error(err); } } }
}

// Public relays used when the page has no ?relay= override. Any one of them working is enough.
export const DEFAULT_RELAYS = [
  'mqtt:wss://broker.hivemq.com:8884/mqtt',
  'mqtt:wss://broker.emqx.io:8084/mqtt',
  'mqtt:wss://test.mosquitto.org:8081/mqtt',
  'peerjs:wss://0.peerjs.com:443/peerjs',
];
export const DEFAULT_ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
  // Best-effort free TURN relay for networks that block direct connections
  { urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turn:openrelay.metered.ca:443?transport=tcp'], username: 'openrelayproject', credential: 'openrelayproject' },
];

// ---------------------------------------------------------------- relays

/** Minimal MQTT 3.1.1 client over WebSocket: CONNECT, SUBSCRIBE (QoS 0), PUBLISH (QoS 0), PINGREQ. */
class MqttRelay {
  constructor(url) { this.url = url; this.name = new URL(url).hostname; this.open = false; this.topics = new Set(); this.buf = new Uint8Array(0); this.pid = 1; }
  start(onOpen, onClose, onMessage) {
    Object.assign(this, { onOpen, onClose, onMessage });
    let ws;
    try { ws = new WebSocket(this.url, ['mqtt']); } catch { return this.fail(); }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(this.packet(0x10, [...str('MQTT'), 4, 0x02, 0, 30], [...str('tir' + rid(14))]));
    ws.onmessage = e => this.read(new Uint8Array(e.data));
    ws.onclose = ws.onerror = () => this.fail();
  }
  fail() {
    if (this.dead) return;
    this.dead = true;
    clearInterval(this.ping);
    const was = this.open;
    this.open = false;
    try { this.ws?.close(); } catch { /* closed */ }
    this.onClose?.(was);
  }
  stop() { this.onClose = null; this.fail(); }
  packet(type, variable, payload = []) {
    const body = [...variable, ...payload];
    const len = [];
    let n = body.length;
    do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; len.push(b); } while (n);
    return new Uint8Array([type, ...len, ...body]);
  }
  read(chunk) {
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf); b.set(chunk, this.buf.length);
    let i = 0;
    while (i + 2 <= b.length) {
      let mult = 1, len = 0, j = i + 1, byte;
      do { if (j >= b.length) { this.buf = b.slice(i); return; } byte = b[j++]; len += (byte & 127) * mult; mult *= 128; } while (byte & 128);
      if (j + len > b.length) break;
      this.handle(b[i], b.subarray(j, j + len));
      i = j + len;
    }
    this.buf = b.slice(i);
  }
  handle(head, body) {
    const type = head >> 4;
    if (type === 2) { // CONNACK
      if (body[1] !== 0) return this.fail();
      this.open = true;
      this.ping = setInterval(() => this.ws.readyState === 1 && this.ws.send(new Uint8Array([0xc0, 0])), 20_000);
      for (const t of this.topics) this.sendSub(t);
      this.onOpen?.();
    } else if (type === 3) { // PUBLISH
      const tl = (body[0] << 8) | body[1];
      const topic = dec.decode(body.subarray(2, 2 + tl));
      const qos = (head >> 1) & 3;
      const start = 2 + tl + (qos ? 2 : 0);
      this.onMessage?.(topic, body.slice(start));
    }
  }
  sendSub(topic) {
    const id = this.pid++ & 0xffff || 1;
    this.ws.send(this.packet(0x82, [id >> 8, id & 255], [...str(topic), 0]));
  }
  subscribe(topic) { this.topics.add(topic); if (this.open) this.sendSub(topic); }
  publish(topic, bytes) {
    if (!this.open || this.ws.readyState !== 1) return false;
    this.ws.send(this.packet(0x30, [...str(topic)], [...bytes]));
    return true;
  }
}
function str(s) { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; }

/** The PeerJS broker used as a plain relay: messages travel as PeerJS "OFFER" frames addressed by peer id. */
class PeerJsRelay {
  constructor(url) { this.url = url; this.name = new URL(url).hostname; this.open = false; }
  start(onOpen, onClose, onMessage, myId) {
    Object.assign(this, { onOpen, onClose, onMessage });
    this.myId = myId;
    let ws;
    try { ws = new WebSocket(`${this.url}?key=peerjs&id=${encodeURIComponent(myId)}&token=${rid(10)}&version=1.5.5`); } catch { return this.fail(); }
    this.ws = ws;
    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'OPEN') {
        this.open = true;
        this.beat = setInterval(() => ws.readyState === 1 && ws.send('{"type":"HEARTBEAT"}'), 5000);
        this.onOpen?.();
      } else if (m.type === 'ID-TAKEN' || m.type === 'ERROR') this.fail();
      else if (m.payload?.tir) { try { this.onMessage?.(null, unb64(m.payload.tir)); } catch { /* bad frame */ } }
    };
    ws.onclose = ws.onerror = () => this.fail();
  }
  fail() {
    if (this.dead) return;
    this.dead = true;
    clearInterval(this.beat);
    const was = this.open;
    this.open = false;
    try { this.ws?.close(); } catch { /* closed */ }
    this.onClose?.(was);
  }
  stop() { this.onClose = null; this.fail(); }
  subscribe() { /* PeerJS delivers by id */ }
  publish(_topic, bytes, dstId) {
    if (!this.open || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify({ type: 'OFFER', dst: dstId, payload: { tir: b64(bytes) } }));
    return true;
  }
}

function makeRelay(spec) {
  const i = spec.indexOf(':');
  const kind = spec.slice(0, i), url = spec.slice(i + 1);
  return kind === 'peerjs' ? new PeerJsRelay(url) : new MqttRelay(url);
}

// ---------------------------------------------------------------- the peer

const CHUNK = 15_000;

export class RoomPeer extends Emitter {
  /**
   * id: this side's address (the interviewer uses the room id; null makes a random one).
   * opts: { room (shared secret, defaults to id), relays: ['mqtt:wss://…', 'peerjs:wss://…'], ice: RTCIceServer[] }
   */
  constructor(id, opts = {}) {
    super();
    this.id = id || 'c' + rid(16);
    this.room = opts.room || id;
    this.specs = opts.relays?.length ? opts.relays : DEFAULT_RELAYS;
    this.ice = opts.ice || DEFAULT_ICE;
    this.open = false;
    this.destroyed = false;
    this.conns = new Map(); // cid → connection
    this.seen = new Set();
    this.pending = new Map(); // cid → offer envelope (re-sent when another relay comes up)
    this.relays = [];
    this.ready = this.init();
  }

  async init() {
    const raw = await crypto.subtle.digest('SHA-256', enc.encode('tir-room-key:' + this.room));
    this.key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    this.myTopic = await this.topicFor(this.id);
    if (this.destroyed) return;
    for (const spec of this.specs) this.startRelay(spec, 0);
  }

  async topicFor(id) { return 'tir/v1/' + hex(await crypto.subtle.digest('SHA-256', enc.encode('tir-topic:' + this.room + ':' + id))).slice(0, 40); }

  startRelay(spec, attempt) {
    if (this.destroyed) return;
    const r = makeRelay(spec);
    this.relays.push(r);
    r.start(
      () => {
        r.subscribe(this.myTopic);
        // Offers sent before this relay was up are repeated on it
        for (const env of this.pending.values()) this.publishOn(r, env);
        this.updateOpen();
      },
      () => {
        this.relays = this.relays.filter(x => x !== r);
        this.updateOpen();
        if (!this.destroyed) setTimeout(() => this.startRelay(spec, attempt + 1), Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
      },
      (_topic, bytes) => this.receive(bytes),
      this.id,
    );
  }

  updateOpen() {
    const open = this.relays.some(r => r.open);
    if (open && !this.open) { this.open = true; this.emit('open', this.id); }
    else if (!open && this.open) { this.open = false; this.emit('disconnected'); }
  }

  relayStatus() { return this.relays.map(r => ({ name: r.name, open: r.open })); }

  async seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out;
  }

  async signal(to, msg) {
    const env = { ...msg, mid: rid(10), from: this.id, to };
    env.bytes = await this.seal(env);
    env.topic = await this.topicFor(to);
    let sent = 0;
    for (const r of this.relays) sent += this.publishOn(r, env) ? 1 : 0;
    return env;
  }
  publishOn(r, env) { try { return r.publish(env.topic, env.bytes, env.to); } catch { return false; } }

  async receive(bytes) {
    let m;
    try { m = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, this.key, bytes.subarray(12)))); }
    catch { return; } // not for us / tampered
    if (m.to !== this.id || this.seen.has(m.mid)) return;
    this.seen.add(m.mid);
    if (this.seen.size > 2000) this.seen = new Set([...this.seen].slice(-1000));
    if (m.kind === 'offer') return this.onOffer(m);
    const c = this.conns.get(m.cid);
    if (!c) { if (m.kind === 'ice') (this.early ||= new Map()).set(m.cid, [...(this.early?.get(m.cid) || []), m.cand]); return; }
    if (m.kind === 'answer') { this.pending.delete(m.cid); c.gotAnswer(m); }
    else if (m.kind === 'ice') c.addIce(m.cand);
    else if (m.kind === 'bye') c.close(false);
  }

  onOffer(m) {
    if (this.conns.has(m.cid)) return;
    const c = m.ctype === 'media' ? new MediaConn(this, m.from, m.cid, false, m.meta) : new DataConn(this, m.from, m.cid, false, m.meta);
    c.offer = m.sdp;
    for (const cand of this.early?.get(m.cid) || []) c.queueIce(cand);
    this.early?.delete(m.cid);
    if (c instanceof DataConn) { c.accept(); this.emit('connection', c); }
    else this.emit('call', c);
  }

  /** Opens a data connection; emits error 'peer-unavailable' if the other side does not answer in time. */
  connect(to, opts = {}) {
    const c = new DataConn(this, to, 'd' + rid(10), true, opts.metadata || null);
    c.start();
    return c;
  }

  call(to, stream, opts = {}) {
    const c = new MediaConn(this, to, 'm' + rid(10), true, opts.metadata || null);
    c.start(stream);
    return c;
  }

  reconnect() { /* relays reconnect by themselves */ }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const c of this.conns.values()) c.close();
    for (const r of this.relays) r.stop();
    this.relays = [];
    this.open = false;
  }
}

// ---------------------------------------------------------------- connections

class BaseConn extends Emitter {
  constructor(peer, remote, cid, initiator, meta) {
    super();
    Object.assign(this, { peer: remote, owner: peer, cid, initiator, metadata: meta, open: false, closed: false, iceQueue: [] });
    peer.conns.set(cid, this);
    this.pc = new RTCPeerConnection({ iceServers: peer.ice });
    this.peerConnection = this.pc;
    this.pc.onicecandidate = e => e.candidate && peer.signal(remote, { kind: 'ice', cid, cand: e.candidate.toJSON() });
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'failed' || st === 'closed') this.close(false);
    };
  }
  async sendOffer(ctype) {
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    const env = await this.owner.signal(this.peer, { kind: 'offer', cid: this.cid, ctype, meta: this.metadata, sdp: this.pc.localDescription.toJSON() });
    this.owner.pending.set(this.cid, env);
    // No answer means the other side is not online (or no relay reaches it yet)
    this.noAnswer = setTimeout(() => {
      if (this.answered || this.closed) return;
      this.owner.pending.delete(this.cid);
      this.close(false);
      this.owner.emit('error', Object.assign(new Error(`Could not reach ${this.peer}`), { type: 'peer-unavailable' }));
    }, 7000);
  }
  async gotAnswer(m) {
    if (this.answered || this.closed) return;
    this.answered = true;
    clearTimeout(this.noAnswer);
    await this.pc.setRemoteDescription(m.sdp);
    for (const c of this.iceQueue.splice(0)) this.pc.addIceCandidate(c).catch(() => {});
  }
  async answerOffer() {
    await this.pc.setRemoteDescription(this.offer);
    const ans = await this.pc.createAnswer();
    await this.pc.setLocalDescription(ans);
    this.answered = true;
    for (const c of this.iceQueue.splice(0)) this.pc.addIceCandidate(c).catch(() => {});
    this.owner.signal(this.peer, { kind: 'answer', cid: this.cid, sdp: this.pc.localDescription.toJSON() });
  }
  queueIce(c) { this.iceQueue.push(c); }
  addIce(c) {
    if (this.pc.remoteDescription && this.answered) this.pc.addIceCandidate(c).catch(() => {});
    else this.iceQueue.push(c);
  }
  close(notify = true) {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    clearTimeout(this.noAnswer);
    this.owner.conns.delete(this.cid);
    this.owner.pending.delete(this.cid);
    if (notify) this.owner.signal(this.peer, { kind: 'bye', cid: this.cid }).catch(() => {});
    try { this.dc?.close(); } catch { /* closed */ }
    try { this.pc.close(); } catch { /* closed */ }
    this.emit('close');
  }
}

class DataConn extends BaseConn {
  start() {
    this.bind(this.pc.createDataChannel('tir', { ordered: true }));
    this.sendOffer('data').catch(e => this.emit('error', e));
  }
  accept() {
    this.pc.ondatachannel = e => this.bind(e.channel);
    this.answerOffer().catch(e => this.emit('error', e));
  }
  bind(dc) {
    this.dc = dc;
    this.parts = new Map();
    dc.onopen = () => { this.open = true; this.emit('open'); };
    dc.onclose = () => this.close(false);
    dc.onmessage = e => {
      const s = e.data;
      if (typeof s !== 'string') return;
      if (s.charCodeAt(0) !== 1) { try { this.emit('data', JSON.parse(s)); } catch { /* ignore */ } return; }
      const [id, i, n, ...rest] = s.slice(1).split('|');
      const part = this.parts.get(id) || [];
      part[Number(i)] = rest.join('|');
      this.parts.set(id, part);
      if (part.filter(x => x !== undefined).length === Number(n)) {
        this.parts.delete(id);
        try { this.emit('data', JSON.parse(part.join(''))); } catch { /* ignore */ }
      }
    };
  }
  send(obj) {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const s = JSON.stringify(obj);
    if (s.length <= CHUNK) return this.dc.send(s);
    const id = rid(6), n = Math.ceil(s.length / CHUNK);
    for (let i = 0; i < n; i++) this.dc.send(`\u0001${id}|${i}|${n}|${s.slice(i * CHUNK, (i + 1) * CHUNK)}`);
  }
}

class MediaConn extends BaseConn {
  start(stream) {
    this.localStream = stream;
    if (stream) for (const t of stream.getTracks()) this.pc.addTrack(t, stream);
    this.listen();
    this.sendOffer('media').catch(e => this.emit('error', e));
  }
  /** Receiving side: answer with our own stream (or none, to only receive). */
  answer(stream) {
    if (stream) for (const t of stream.getTracks()) this.pc.addTrack(t, stream);
    this.listen();
    this.answerOffer().catch(e => this.emit('error', e));
  }
  listen() {
    let emitted = null;
    this.pc.ontrack = e => {
      const s = e.streams[0] || new MediaStream([e.track]);
      this.remoteStream = s;
      this.open = true;
      // Emit once all tracks of the first stream have arrived (a tick later), like PeerJS
      clearTimeout(emitted);
      emitted = setTimeout(() => this.emit('stream', s), 0);
    };
  }
}
