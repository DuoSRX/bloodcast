import {webgpu, canvas2d} from './display.js';

const $ = selector => document.querySelector(selector);
const status = $('#status');
const decoder = new TextDecoder();

function controller() {
  const keys = {ArrowLeft: 64, ArrowRight: 128, ArrowUp: 16, ArrowDown: 32,
                KeyZ: 4, KeyX: 2, Enter: 8};
  const held = new Map();
  const buttons = [...document.querySelectorAll('[data-bit]')];
  window.addEventListener('keydown', e => {
    if (!keys[e.code] || e.metaKey || e.altKey || e.ctrlKey || e.target.matches('select,input')) return;
    if (e.code === 'Enter' && e.target.matches('button')) return;
    e.preventDefault();
    held.set(e.code, keys[e.code]);
  });
  window.addEventListener('keyup', e => held.delete(e.code));
  window.addEventListener('blur', () => held.clear());
  for (const button of buttons) {
    button.onpointerdown = e => {
      button.setPointerCapture(e.pointerId);
      held.set(e.pointerId, Number(button.dataset.bit));
    };
    button.onlostpointercapture = e => held.delete(e.pointerId);
  }
  let pollGamepads = Boolean(navigator.getGamepads);
  return () => {
    let pressed = 0;
    for (const bit of held.values()) pressed |= bit;
    let pad;
    if (pollGamepads) {
      try {
        pad = Array.from(navigator.getGamepads()).find(Boolean);
      } catch (error) {
        // A host can disable gamepads through Permissions Policy.
        pollGamepads = false;
        console.warn('Gamepad access unavailable', error);
      }
    }
    if (pad) {
      for (const [i, bit] of [[0,4], [1,2], [9,8], [12,16], [13,32], [14,64], [15,128]]) {
        if (pad.buttons[i]?.pressed) pressed |= bit;
      }
      if (pad.axes[0] < -0.45) pressed |= 64;
      if (pad.axes[0] > 0.45) pressed |= 128;
      if (pad.axes[1] < -0.45) pressed |= 16;
      if (pad.axes[1] > 0.45) pressed |= 32;
    }
    for (const b of buttons) b.classList.toggle('held', Boolean(pressed & b.dataset.bit));
    return 0xffff ^ pressed;
  };
}

function mixer() {
  let context, next = 0;
  const sound = $('#sound');
  sound.onclick = async () => {
    if (context) {
      await context.close();
      context = undefined;
      next = 0;
    } else {
      context = new AudioContext();
      await context.resume();
    }
    sound.textContent = context ? 'Sound on' : 'Sound off';
    sound.setAttribute('aria-pressed', String(Boolean(context)));
  };
  return (e, id) => {
    if (!context || context.state !== 'running' || next > context.currentTime + 0.15) return;
    const ptr = e.bc_audio_ptr(id) >>> 0, count = e.bc_audio_len(id);
    const samples = new Float32Array(e.memory.buffer, ptr, count);
    const clip = context.createBuffer(2, count / 2, 48000);
    for (let channel = 0; channel < 2; channel++) {
      const values = clip.getChannelData(channel);
      for (let i = 0; i < values.length; i++) values[i] = samples[i * 2 + channel];
    }
    const source = context.createBufferSource();
    source.buffer = clip;
    source.connect(context.destination);
    if (next < context.currentTime) next = context.currentTime + 0.03;
    source.start(next);
    next += clip.duration;
  };
}

function report(error) {
  status.textContent = 'Stopped';
  $('#serial').textContent = error.message;
  console.error(error);
}

async function boot() {
  const response = await fetch('./game.wasm');
  if (!response.ok) throw new Error('Could not load web/game.wasm. Build the exported package first.');
  const {instance} = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const e = instance.exports;
  e.__wasm_call_ctors?.();
  const size = e.bc_output_size();
  const base = e.blood_alloc(size, 16) >>> 0;
  if (!base) throw new Error('Output allocation failed');
  const shaderSize = e.bc_wgsl(base, e.bc_wgsl_len());
  const shader = decoder.decode(new Uint8Array(e.memory.buffer, base, shaderSize));
  let canvas = $('canvas'), present, backend = 'WebGPU';
  function fallback(reason) {
    console.warn('Switching to Canvas2D', reason);
    // A canvas cannot switch its context type after getContext succeeds.
    const fresh = canvas.cloneNode();
    canvas.replaceWith(fresh);
    canvas = fresh;
    present = canvas2d(canvas);
    backend = 'Canvas2D';
    status.textContent = backend;
  }
  try {
    if (!navigator.gpu) throw new Error('WebGPU unavailable');
    present = await webgpu(canvas, navigator.gpu, shader, fallback);
  } catch (error) {
    fallback(error);
  }
  const pad = controller(), play = mixer();
  let id, paused, stopped, hz, deadline = 0, last = 0, frames = 0;
  function configure() {
    hz = Number($('#fps').value);
    e.bc_set_enhancements(id, Number($('#wide').checked), Number($('#scale').value),
                          hz, Number($('#wire').checked));
    deadline = 0;
  }
  function pause(value) {
    paused = value;
    $('#pause').textContent = paused ? 'Resume' : 'Pause';
    status.textContent = paused ? 'Paused' : backend;
    deadline = 0;
    last = 0;
  }
  function reset() {
    if (id) e.bc_release(id);
    id = e.bc_init(base);
    if (!id) throw new Error('The guest could not start');
    stopped = false;
    configure();
    pause(false);
  }
  $('#pause').onclick = () => stopped ? reset() : pause(!paused);
  $('#reset').onclick = reset;
  for (const el of document.querySelectorAll('input,select')) el.onchange = configure;
  reset();
  function tick(now) {
    requestAnimationFrame(tick);
    if (paused || document.hidden || now + 0.5 < deadline) return;
    const interval = 1000 / hz;
    deadline = Math.max(deadline + interval, now + interval * 0.5);
    try {
      e.bc_set_pad(id, pad());
      const result = e.bc_step_frame(id, base, size);
      if (!result) throw new Error('Guest execution failed');
      const w = e.bc_fb_width(id), h = e.bc_fb_height(id), ptr = e.bc_fb_ptr(id) >>> 0;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        $('.video').style.aspectRatio = w + '/' + h;
      }
      // Reacquire all views after calls that can grow Wasm memory.
      present(new Uint8ClampedArray(e.memory.buffer, ptr, w * h * 4), w, h);
      play(e, id);
      const serial = e.bc_scif_ptr(id) >>> 0, length = e.bc_scif_len(id);
      const log = decoder.decode(new Uint8Array(e.memory.buffer, serial, length));
      if ($('#serial').textContent !== log) $('#serial').textContent = log;
      frames++;
      if (!last || now - last >= 750) {
        const speed = last ? ' · ' + Math.round(frames * 1000 / (now - last)) + ' fps' : '';
        $('#stats').textContent = w + ' × ' + h + speed;
        frames = 0;
        last = now;
      }
      if (result === 2) {
        stopped = true;
        pause(true);
        status.textContent = 'Guest halted';
        $('#pause').textContent = 'Restart';
      }
    } catch (error) {
      stopped = paused = true;
      $('#pause').textContent = 'Restart';
      report(error);
    }
  }
  requestAnimationFrame(tick);
}
boot().catch(report);
