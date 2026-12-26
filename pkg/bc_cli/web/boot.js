import {display} from './display.js';

const $ = selector => document.querySelector(selector);
const status = $('#status');
const decoder = new TextDecoder();

const keys = {
  ArrowLeft: 64, ArrowRight: 128, ArrowUp: 16, ArrowDown: 32,
  KeyJ: 64, KeyL: 128, KeyI: 16, KeyK: 32,
  KeyZ: 4, KeyX: 2, KeyA: 1024, KeyS: 512, Enter: 8, KeyQ: 65536, KeyE: 131072,
};
const gamepadBits = [[0, 4], [1, 2], [2, 1024], [3, 512], [9, 8],
  [12, 16], [13, 32], [14, 64], [15, 128]];

function controller() {
  const held = new Map();
  const buttons = [...document.querySelectorAll('[data-bit]')];
  const indicator = $('#gamepad');
  window.addEventListener('keydown', e => {
    if (!keys[e.code] || e.metaKey || e.altKey || e.ctrlKey) return;
    if (e.code.startsWith('Arrow') && e.target.matches('input,select')) return;
    if (e.code === 'Enter' && e.target.matches('button,summary,select')) return;
    e.preventDefault();
    held.set(e.code, keys[e.code]);
  });
  window.addEventListener('keyup', e => {
    // macOS sends no keyup for keys released while Command is down.
    if (e.key === 'Meta') held.clear();
    else held.delete(e.code);
  });
  window.addEventListener('blur', () => held.clear());
  for (const button of buttons) {
    button.onpointerdown = e => {
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      held.set(e.pointerId, Number(button.dataset.bit));
    };
    button.onlostpointercapture = e => held.delete(e.pointerId);
    button.oncontextmenu = e => e.preventDefault();
  }
  let poll = Boolean(navigator.getGamepads), connected;
  return (e, id) => {
    let bits = 0, pad;
    for (const bit of held.values()) bits |= bit;
    if (poll) {
      try {
        const pads = Array.from(navigator.getGamepads()).filter(p => p && p.connected !== false);
        pad = pads.find(p => p.mapping === 'standard') ?? pads[0];
      } catch (error) {
        poll = false;
        console.warn('Gamepad access unavailable', error);
      }
    }
    if (connected !== pad?.id) {
      connected = pad?.id;
      indicator.textContent = pad ? 'Gamepad connected' : 'Keyboard / touch';
      indicator.title = connected ?? '';
      indicator.classList.toggle('connected', Boolean(pad));
    }
    // Keyboard directions drive both Maple's digital pad and its analog stick.
    const axis = (neg, pos) => (bits & (neg | pos)) === neg ? 0 : (bits & (neg | pos)) === pos ? 255 : 128;
    let x = axis(64, 128), y = axis(16, 32);
    let left = bits & 65536 ? 255 : 0, right = bits & 131072 ? 255 : 0;
    if (pad) {
      for (const [i, bit] of gamepadBits) if (pad.buttons[i]?.pressed) bits |= bit;
      left = Math.max(left, Math.round(255 * (pad.buttons[6]?.value || 0)));
      right = Math.max(right, Math.round(255 * (pad.buttons[7]?.value || 0)));
      const dx = pad.axes[0] || 0, dy = pad.axes[1] || 0;
      const radius = Math.hypot(dx, dy);
      if (radius > 0.12) {
        const scale = Math.min(1, (radius - 0.12) / 0.88) / radius;
        x = Math.round(127.5 * (1 + dx * scale));
        y = Math.round(127.5 * (1 + dy * scale));
        // Keep stick control in digital-only guests such as kos_demo.
        if (dx < -0.45) bits |= 64;
        if (dx > 0.45) bits |= 128;
        if (dy < -0.45) bits |= 16;
        if (dy > 0.45) bits |= 32;
      }
    }
    const active = bits | (left ? 65536 : 0) | (right ? 131072 : 0);
    for (const b of buttons) b.classList.toggle('held', Boolean(active & b.dataset.bit));
    e.bc_set_pad_full(id, (~bits) & 0xffff, left, right, x, y);
  };
}

// Enter is Start and the arrows are the D-pad. After a mouse or touch, take
// focus off the control so those keys reach the guest instead of pressing
// Reset again. Keyboard navigation keeps its focus.
function returnFocus() {
  let pointer = false;
  window.addEventListener('pointerdown', () => { pointer = true; }, true);
  window.addEventListener('keydown', () => { pointer = false; }, true);
  function release({type}) {
    // The click that opens a select must not close it again.
    const el = document.activeElement;
    if (pointer && el?.matches(type === 'click' ? 'button,summary,input' : 'select,input')) el.blur();
  }
  window.addEventListener('click', release);
  window.addEventListener('change', release);
}

// A single consumer owns the ring. Transfer PCM blocks over the worklet port
// so plain static hosts need neither SharedArrayBuffer nor isolation headers.
class StereoRing {
  constructor() {
    this.samples = new Float32Array(8192);
    this.clear();
  }
  clear() {
    this.read = this.write = 0;
    this.primed = false;
  }
  push(block) {
    for (let i = 0; i < block.length; i++) this.samples[this.write++ & 8191] = block[i];
    this.read = Math.max(this.read, this.write - this.samples.length);
  }
  pull(left, right) {
    // Start with two 60 Hz frames of headroom and re-prime on underrun.
    if (this.write - this.read >= 3200) this.primed = true;
    for (let i = 0; i < left.length; i++) {
      if (this.read === this.write) this.primed = false;
      left[i] = this.primed ? this.samples[this.read++ & 8191] : 0;
      right[i] = this.primed ? this.samples[this.read++ & 8191] : 0;
    }
  }
}

async function audioSink(context) {
  if (context.sampleRate === 48000 && context.audioWorklet && window.AudioWorkletNode) {
    const source = StereoRing.toString() + `
      class AicaOutput extends AudioWorkletProcessor {
        constructor() {
          super();
          this.ring = new StereoRing();
          this.port.onmessage = ({data}) => data ? this.ring.push(data) : this.ring.clear();
        }
        process(_, outputs) {
          this.ring.pull(outputs[0][0], outputs[0][1]);
          return true;
        }
      }
      registerProcessor('aica-output', AicaOutput);`;
    let url;
    try {
      url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
      await context.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(context, 'aica-output', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      });
      node.connect(context.destination);
      return {
        push(samples) {
          const block = samples.slice();
          node.port.postMessage(block, [block.buffer]);
        },
        clear() { node.port.postMessage(null); },
      };
    } catch (error) {
      console.warn('AudioWorklet unavailable', error);
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }
  if (context.sampleRate === 48000 && context.createScriptProcessor) {
    try {
      const ring = new StereoRing();
      const node = context.createScriptProcessor(1024, 0, 2);
      node.onaudioprocess = ({outputBuffer}) => ring.pull(outputBuffer.getChannelData(0), outputBuffer.getChannelData(1));
      node.connect(context.destination);
      ring.node = node; // Older browsers collect an unreferenced processor.
      return ring;
    } catch (error) {
      console.warn('ScriptProcessor unavailable', error);
    }
  }
  // AudioBufferSourceNode also handles devices fixed to another sample rate.
  const active = new Set();
  let next = 0;
  return {
    push(samples) {
      if (next > context.currentTime + 0.1) return;
      const clip = context.createBuffer(2, samples.length / 2, 48000);
      for (let channel = 0; channel < 2; channel++) {
        const data = clip.getChannelData(channel);
        for (let i = 0; i < data.length; i++) data[i] = samples[i * 2 + channel];
      }
      const node = context.createBufferSource();
      node.buffer = clip;
      node.connect(context.destination);
      node.onended = () => active.delete(node);
      active.add(node);
      if (next < context.currentTime) next = context.currentTime + 0.03;
      node.start(next);
      next += clip.duration;
    },
    clear() {
      for (const node of active) node.stop();
      active.clear();
      next = 0;
    },
  };
}

function mixer() {
  const sound = $('#sound');
  const Audio = window.AudioContext || window.webkitAudioContext;
  let context, sink, muted = false;
  const pending = [];
  function clear() {
    pending.length = 0;
    sink?.clear();
  }
  function label() {
    if (sound.disabled) return;
    const quiet = muted || context?.state !== 'running';
    $('#sound-label').textContent = quiet ? 'Unmute' : 'Mute';
    sound.setAttribute('aria-pressed', String(quiet));
  }
  async function unlock() {
    if (!Audio || muted || context?.state === 'running') return;
    try {
      if (!context) {
        try { context = new Audio({sampleRate: 48000, latencyHint: 'interactive'}); }
        catch { context = new Audio(); }
        context.onstatechange = label;
        audioSink(context).then(output => {
          sink = output;
          for (const samples of pending) sink.push(samples);
          pending.length = 0;
        }).catch(error => {
          console.warn('Audio output unavailable', error);
          sound.disabled = true;
          $('#sound-label').textContent = 'No audio';
        });
      }
      await context.resume();
      label();
    } catch (error) {
      console.warn('Audio suspended', error);
    }
  }
  if (!Audio) {
    sound.disabled = true;
    $('#sound-label').textContent = 'No audio';
  }
  const interact = e => { if (!sound.contains(e.target)) unlock(); };
  window.addEventListener('pointerdown', interact);
  window.addEventListener('pointerup', interact);
  window.addEventListener('keydown', interact);
  sound.onclick = () => {
    muted = !muted && context?.state === 'running';
    if (muted) clear();
    else unlock();
    label();
  };
  return {
    clear,
    mix(e, id, base, size) {
      // Keep the emulated AICA clock moving even while output is muted.
      const count = e.bc_audio_mix(id, base, size);
      if (!muted && !sound.disabled && context?.state === 'running' && count) {
        const ptr = e.bc_audio_ptr(id) >>> 0;
        const samples = new Float32Array(e.memory.buffer, ptr, count);
        if (sink) sink.push(samples);
        // A first-gesture reset can start a chime while addModule is pending.
        else if (pending.length < 5) pending.push(samples.slice());
      }
    },
  };
}

function report(error) {
  status.textContent = 'Stopped';
  $('#serial').textContent = error.message;
  $('#console').open = true;
  console.error(error);
}

function lcdDisplay(e, id) {
  // A cached pre-LCD module can still play through the software renderer.
  if (!e.bc_vmu_lcd_revision) return () => {};
  const context = $('#lcd').getContext('2d', {alpha: false});
  const image = context.createImageData(48, 32);
  let revision;
  return () => {
    const next = e.bc_vmu_lcd_revision(id);
    if (next === revision) return;
    revision = next;
    const active = e.bc_vmu_lcd_active(id);
    $('#lcd-status').textContent = active ? 'Live' : 'Idle';
    const ptr = e.bc_vmu_lcd_ptr(id) >>> 0;
    const pixels = new Uint8Array(e.memory.buffer, ptr, 48 * 32);
    const ink = [35, 52, 41, 255], paper = [174, 194, 154, 255];
    for (let i = 0; i < pixels.length; i++) image.data.set(active && pixels[i] ? ink : paper, i * 4);
    context.putImageData(image, 0, 0);
  };
}

function download(filename, bytes) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], {type: 'application/octet-stream'}));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function fileControls(e, id, restored, fail) {
  if (!e.bc_load_guest) return;
  const controls = $('.files'), notice = $('#notice');
  const cardSize = 128 * 1024;
  let slot, name = 'bloodcast', busy = false;
  controls.disabled = false;
  async function run(action) {
    if (controls.disabled || busy) return;
    busy = true;
    notice.classList.remove('error');
    try {
      notice.textContent = await action();
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) return fail(error);
      notice.classList.add('error');
      notice.textContent = error.message;
    } finally { busy = false; }
  }
  function copy(ptr, size) {
    return new Uint8Array(e.memory.buffer, ptr >>> 0, size).slice();
  }
  function save() {
    const size = e.bc_save_state(id);
    return copy(e.bc_state_ptr(id), size);
  }
  function load(bytes, loadFile, ...options) {
    const size = bytes.byteLength;
    const ptr = e.blood_alloc(size, 16) >>> 0;
    if (!ptr) throw new Error('File allocation failed');
    new Uint8Array(e.memory.buffer, ptr, size).set(bytes);
    const loaded = loadFile(id, ptr, size, ...options);
    // Only a trap skips this. It abandons the whole instance, allocator included.
    e.blood_free(ptr, size);
    if (!loaded) throw new Error('File refused. Check the format and guest.');
  }
  function restore(bytes) {
    load(bytes, e.bc_load_state);
    restored(false);
  }
  $('#quick-save').onclick = () => run(() => {
    slot = save();
    $('#quick-load').disabled = false;
    return 'Quicksaved in this tab';
  });
  $('#quick-load').onclick = () => run(() => {
    restore(slot);
    return 'Quick slot restored';
  });
  $('#save-state').onclick = () => run(() => {
    download(name + '.bcss', save());
    return 'State exported';
  });
  $('#save-vmu').onclick = () => run(() => {
    download('A1.vmu', copy(e.bc_vmu_bytes_ptr(id), cardSize));
    return 'VMU exported';
  });

  function open(file, kind) {
    if (!file) return;
    run(async () => {
      if (!file.size) throw new Error('Empty file');
      if (kind === 'vmu' && file.size !== cardSize) throw new Error('A VMU image must be 128 KiB');
      if (kind === 'state' && file.size > 145 * 1024 * 1024) throw new Error('State exceeds 145 MiB');
      if (kind === 'guest') {
        if (!/\.(elf|bin)$/i.test(file.name)) throw new Error('Choose an SH-4 .elf or .bin');
        if (file.size > 64 * 1024 * 1024) throw new Error('Guest exceeds 64 MiB');
      }
      const format = /\.elf$/i.test(file.name) ? 1 : $('#scrambled').checked ? 2 : 0;
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (controls.disabled) return 'Restart the player first';
      if (kind === 'vmu') {
        load(bytes, e.bc_load_vmu);
        return 'VMU A1 replaced';
      }
      if (kind === 'state') {
        restore(bytes);
        return 'State restored';
      }
      load(bytes, e.bc_load_guest, format);
      name = file.name.replace(/\.[^.]+$/, '');
      $('#guest-name').textContent = file.name;
      slot = null;
      $('#quick-load').disabled = true;
      restored(true);
      return 'Guest loaded · Drop another .elf or .bin to switch';
    });
  }
  for (const [button, kind] of [['open-guest', 'guest'], ['load-state', 'state'], ['load-vmu', 'vmu']]) {
    const input = $('#' + kind + '-file');
    $('#' + button).onclick = () => input.click();
    input.onchange = () => {
      open(input.files[0], kind);
      input.value = '';
    };
  }
  window.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    document.body.classList.add('drag');
  });
  window.addEventListener('dragleave', event => {
    if (!event.relatedTarget) document.body.classList.remove('drag');
  });
  window.addEventListener('drop', event => {
    event.preventDefault();
    document.body.classList.remove('drag');
    open(event.dataTransfer.files[0], 'guest');
  });
}

async function boot() {
  const audio = mixer();
  const response = await fetch('./game.wasm');
  if (!response.ok) throw new Error('Could not load web/game.wasm. Build the exported package first.');
  const {instance} = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const e = instance.exports;
  e.__wasm_call_ctors?.();
  const size = e.bc_output_size();
  const base = e.blood_alloc(size, 16) >>> 0;
  if (!base) throw new Error('Output allocation failed');
  const id = e.bc_init(base);
  if (!id) throw new Error('The guest could not start');
  const present = await display($('#gpu'), $('#software'), $('#backend'), e, id, base, size, refresh);
  const lcd = lcdDisplay(e, id);
  const pad = controller();
  returnFocus();
  let paused = false, stopped = false, dead = false, hz, deadline = 0, last = 0, frames = 0;
  function configure() {
    if (dead) return;
    hz = Number($('#fps').value);
    e.bc_set_enhancements(id, Number($('#wide').checked), Number($('[name=scale]:checked').value),
                          hz, Number($('#wire').checked));
    deadline = 0;
    if (paused) refresh();
  }
  function pause(value) {
    paused = value;
    $('#pause-label').textContent = paused ? 'Play' : 'Pause';
    $('#pause').classList.toggle('paused', paused);
    status.textContent = paused ? 'Paused' : 'Running';
    $('#rate').textContent = '—';
    deadline = last = frames = 0;
    audio.clear();
  }
  function fail(error) {
    // A Wasm trap abandons the player mid-call, so its handle is unusable.
    dead = error instanceof WebAssembly.RuntimeError;
    if (dead) {
      $('.files').disabled = true;
      $('#crt').disabled = true;
    }
    stopped = true;
    pause(true);
    $('#pause-label').textContent = 'Restart';
    report(error);
  }
  function reset() {
    if (dead) return location.reload();
    try {
      if (!e.bc_reset(id)) throw new Error('The guest could not restart');
    } catch (error) { return fail(error); }
    stopped = false;
    pause(false);
  }
  function refresh() {
    if (dead) return;
    try { paint(); } catch (error) { fail(error); }
  }
  function paint() {
    lcd();
    const [w, h] = present();
    const dimensions = w + ' × ' + h;
    if ($('#stats').textContent !== dimensions) $('#stats').textContent = dimensions;
  }
  $('#pause').onclick = () => stopped ? reset() : pause(!paused);
  $('#reset').onclick = reset;
  for (const el of document.querySelectorAll('aside input, aside select')) el.onchange = configure;
  fileControls(e, id, guest => {
    const stayPaused = !guest && paused && !stopped;
    stopped = false;
    pause(stayPaused);
    $('#serial').textContent = '';
    // Keep host display controls and the guest's frame budget in sync.
    lcd();
    configure();
  }, fail);
  document.addEventListener('visibilitychange', () => {
    deadline = last = frames = 0;
    audio.clear();
  });
  configure();
  pause(false);
  $('#pause').disabled = $('#reset').disabled = false;

  function tick(now) {
    if (dead) return;
    requestAnimationFrame(tick);
    if (document.hidden) return;
    try {
      pad(e, id);
      if (paused || now + 0.5 < deadline) return;
      // A 60 Hz display can run two 120 Hz guest steps per animation frame.
      // Bound catch-up after a stall and present only the latest scene.
      const interval = 1000 / hz;
      if (!deadline || now - deadline > interval * 4) deadline = now;
      do {
        const result = e.bc_advance(id, base, size);
        if (!result) throw new Error('Guest execution failed');
        audio.mix(e, id, base, size);
        deadline += interval;
        frames++;
        stopped = result === 2;
      } while (!stopped && now + 0.5 >= deadline);
      paint();
      const serial = e.bc_scif_ptr(id) >>> 0, length = e.bc_scif_len(id);
      const log = decoder.decode(new Uint8Array(e.memory.buffer, serial, length));
      if ($('#serial').textContent !== log) {
        $('#serial').textContent = log;
        $('#serial').scrollTop = $('#serial').scrollHeight;
      }
      if (!last || now - last >= 750) {
        if (last) $('#rate').textContent = Math.round(frames * 1000 / (now - last));
        frames = 0;
        last = now;
      }
      if (stopped) {
        pause(true);
        status.textContent = 'Guest halted';
        $('#pause-label').textContent = 'Restart';
      }
    } catch (error) { fail(error); }
  }
  requestAnimationFrame(tick);
}
boot().catch(report);
