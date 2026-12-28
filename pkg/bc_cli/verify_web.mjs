// Drive an exported player in headless Chrome with real WebGPU:
//   CHROME=<binary> node verify_web.mjs <export>/web
// Scenes go through the same ABI the guest exposes, then through the page.
import {raw, dualGuest, mapleGuest, chdImage, gdiSet, firmware} from './verify_guest.mjs';
import {spawn} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {extname, join} from 'node:path';

const root = process.argv[2];
const binary = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const types = {'.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm'};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Runs in the page. Every accessor call detaches the previous memory views,
// exactly like an allocation inside the guest that grows its memory.
function harness(D, bindOutput) {
  const memory = new WebAssembly.Memory({initial: 64});
  const bits = value => new Uint32Array(new Float32Array([value]).buffer)[0];
  function abi({w = 640, h = 480, inset = 0, bg = 0xff000000, wire = 0, shadow = 0, threshold = 0, autosort = 0, calls, textures = [],
                fogRam = 0, fogVert = 0, clampMin = 0, clampMax = 0, density = 0, fogTable = {}}) {
    const vertices = [], words = [];
    for (const c of calls) {
      words.push(vertices.length / 13, c.v.length, c.list ?? 0, c.isp ?? 0xc0000000, c.tsp ?? 0, c.pcw ?? 0,
        c.tex ?? 0xffffffff, c.ref ?? 128, ...(c.clip ?? [0, 0, 640, 480]), c.adjust ?? 4,
        (textures[c.tex]?.bump ?? 0) | ((c.mode ?? 0) << 1));
      vertices.push(...c.v.flat());
    }
    const header = [w, h, bits(640 + 2 * inset), bits(480), bits(inset), bg, wire, shadow,
      vertices.length / 13, calls.length, textures.length, fogRam, fogVert, clampMin, clampMax, bits(density),
      ...Array.from({length: 128}, (_, i) => fogTable[i] ?? 0), autosort];
    const verticesAt = header.length * 4, callsAt = verticesAt + vertices.length * 4;
    let at = callsAt + words.length * 4;
    new Uint32Array(memory.buffer, 0, header.length).set(header);
    new Float32Array(memory.buffer, verticesAt, vertices.length).set(vertices);
    new Uint32Array(memory.buffer, callsAt, words.length).set(words);
    const pointers = textures.map(t => {
      new Uint8Array(memory.buffer, at, t.rgba.length).set(t.rgba);
      at += t.rgba.length;
      return at - t.rgba.length;
    });
    const get = {
      meta_ptr: () => 0, meta_len: () => verticesAt, cull_threshold: () => threshold,
      vertices_ptr: () => verticesAt, vertices_len: () => vertices.length * 4,
      calls_ptr: () => callsAt, calls_len: () => words.length * 4,
      tex_id_hi: i => textures[i].id, tex_id_lo: () => 0, tex_mip_ptr: i => pointers[i],
      tex_mip_levels: i => textures[i].levels ?? 1,
      tex_mip_len: i => textures[i].rgba.length, tex_width: i => textures[i].w, tex_height: i => textures[i].h,
    };
    const e = {memory};
    for (const [name, read] of Object.entries(get)) e['bc_scene_' + name] = (_, i) => { memory.grow(0); return read(i); };
    return e;
  }
  const canvas = document.body.appendChild(document.createElement('canvas'));
  const errors = [];
  let renderer, restricted, coarse;
  async function read(e, id, w, h, crt = false, noStorage = false, depth24 = false) {
    if (!renderer) {
      const device = await (await navigator.gpu.requestAdapter()).requestDevice();
      device.addEventListener('uncapturederror', event => errors.push(event.error.message));
      const format = navigator.gpu.getPreferredCanvasFormat();
      renderer = await D.webgpu(canvas, device, format);
      restricted = await D.webgpu(canvas, device, format, {maxStorageBuffersInFragmentStage: 0});
      // Read depth24plus back the way a 24-bit attachment stores it. Many
      // GPUs, Apple's included, substitute a 32-bit float.
      const {createShaderModule} = device;
      device.createShaderModule = desc => createShaderModule.call(device, {...desc, code:
        desc.code.replace(/textureLoad\(opaqueDepth, .*?, 0\)/, 'round($& * 16777215.0) / 16777215.0')});
      coarse = await D.webgpu(canvas, device, format);
      delete device.createShaderModule;
    }
    canvas.width = w;
    canvas.height = h;
    const draw = noStorage ? restricted : depth24 ? coarse : renderer;
    if (!draw(e, id, crt)) return null;
    const context = new OffscreenCanvas(w, h).getContext('2d', {willReadFrequently: true});
    context.drawImage(canvas, 0, 0);
    await new Promise(resolve => setTimeout(resolve, 20));
    if (errors.length) throw new Error(errors[0]);
    return context.getImageData(0, 0, w, h).data;
  }
  window.quad = (x0, y0, x1, y1, z, color, [u0, v0, u1, v1] = [0, 0, 1, 1], offset = [0, 0, 0, 0]) => {
    const p = (x, y, u, v) => [x, y, z, u, v, ...color, ...offset];
    const a = p(x0, y0, u0, v0), b = p(x1, y0, u1, v0), c = p(x0, y1, u0, v1), d = p(x1, y1, u1, v1);
    return [a, b, c, b, d, c];
  };
  window.tsp = (src, dst, extra = 0) => ((src << 29) | (dst << 26) | extra | 0x100000) >>> 0;
  window.scene = async (s, points) => {
    const w = s.w ?? 640, data = await read(abi(s), 0, w, s.h ?? 480, s.crt, s.noStorage, s.depth24);
    return data && points.map(([x, y]) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)]);
  };
  window.dualParity = async bytes => {
    const {instance} = await WebAssembly.instantiate(await (await fetch('/game.wasm')).arrayBuffer(), {});
    const e = bindOutput(instance.exports);
    e.__wasm_call_ctors?.();
    const size = e.bc_output_size(), base = e.blood_alloc(size, 16) >>> 0, id = e.bc_init(base);
    const ptr = e.blood_alloc(bytes.length, 16) >>> 0;
    new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
    if (!e.bc_load_guest(id, ptr, bytes.length, 0) || e.bc_step_frame(id, base, size) !== 1 || !e.bc_extract_scene(id)) {
      throw new Error('dual-volume guest did not present a TA scene');
    }
    const calls = new Uint32Array(e.memory.buffer, e.bc_scene_calls_ptr(id), e.bc_scene_calls_len(id) / 4);
    const modes = [13, 27, 41].map(i => calls[i] >>> 1);
    const sample = pixels => [4, 24].map(i => [...pixels.slice(i * 641 * 4, i * 641 * 4 + 3)]);
    const cpu = sample(new Uint8Array(e.memory.buffer, e.bc_fb_ptr(id), e.bc_fb_len(id)));
    const gpu = sample(await read(e, id, 640, 480));
    e.bc_release(id);
    e.blood_free(ptr, bytes.length);
    e.blood_free(base, size);
    return {modes, cpu, gpu};
  };
  // Share of pixels where WebGPU and the software renderer visibly disagree.
  window.parity = async () => {
    const {instance} = await WebAssembly.instantiate(await (await fetch('/game.wasm')).arrayBuffer(), {});
    const e = bindOutput(instance.exports);
    e.__wasm_call_ctors?.();
    const size = e.bc_output_size(), base = e.blood_alloc(size, 16) >>> 0, id = e.bc_init(base);
    e.bc_step_frame(id, base, size);
    const software = new Uint8Array(e.memory.buffer, e.bc_fb_ptr(id) >>> 0, e.bc_fb_len(id)).slice();
    e.bc_extract_scene(id);
    const data = await read(e, id, 640, 480);
    let wrong = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ([0, 1, 2].some(k => Math.abs(data[i + k] - software[i + k]) > 3)) wrong++;
    }
    return wrong * 4 / data.length;
  };
}

// Also in the page, before boot.js: observe the guest ABI and the GPU device.
function spy(loseDevice) {
  // Capture Blob URLs before a download reaches the host filesystem.
  window.downloads = {};
  HTMLAnchorElement.prototype.click = function () { downloads[this.download] = this.href; };
  window.upload = (name, data, picker) => window.files({[name]: data}, picker);
  window.files = (entries, picker) => {
    const dataTransfer = new DataTransfer();
    for (const [name, data] of Object.entries(entries)) dataTransfer.items.add(new File([data], name));
    if (picker) {
      const input = document.querySelector(picker);
      input.files = dataTransfer.files;
      input.dispatchEvent(new Event('change', {bubbles: true}));
    } else window.dispatchEvent(new DragEvent('drop', {dataTransfer, cancelable: true}));
  };
  window.trackReads = [];
  const {slice, arrayBuffer} = File.prototype;
  File.prototype.slice = function (offset, end) {
    trackReads.push([this.name, offset, end - offset]);
    if (window.badRead && this.name === 'track 01.bin' && offset >= badRead) {
      return {arrayBuffer: () => new Promise((_, reject) => setTimeout(() => reject(new Error('Media removed')), 400))};
    }
    return slice.apply(this, arguments);
  };
  File.prototype.arrayBuffer = function () {
    if (/\.(chd|gdi|raw)$|^track/i.test(this.name)) throw new Error('Attempt to read an entire disc file');
    return arrayBuffer.apply(this, arguments);
  };
  window.ports = [];
  window.seen = new Set();
  window.shots = new Set();
  window.devices = 0;
  const {submit} = GPUQueue.prototype;
  GPUQueue.prototype.submit = function () {
    submit.apply(this, arguments);
    if (window.brittle) device.destroy();
  };
  window.mips = window.af = window.levels = 0;
  const {createSampler, createTexture} = GPUDevice.prototype;
  GPUDevice.prototype.createSampler = function (desc) {
    if (desc?.maxAnisotropy === 16 && desc.mipmapFilter === 'linear') af++;
    return createSampler.apply(this, arguments);
  };
  GPUDevice.prototype.createTexture = function (desc) {
    if (desc.label === 'HD replacement') levels = desc.mipLevelCount;
    return createTexture.apply(this, arguments);
  };
  const {beginRenderPass} = GPUCommandEncoder.prototype;
  GPUCommandEncoder.prototype.beginRenderPass = function (desc) {
    if (desc.label === 'HD mipmap') mips++;
    return beginRenderPass.apply(this, arguments);
  };
  const {instantiate} = WebAssembly;
  window.resets = window.traps = 0;
  WebAssembly.instantiate = async (...args) => {
    const e = {...(await instantiate(...args)).instance.exports};
    const {bc_reset, bc_set_pad_full, bc_advance, bc_load_state, blood_free} = e;
    e.bc_reset = id => { resets++; return bc_reset(id); };
    e.bc_set_pad_full = (id, ...values) => { window.pad = ports[0] = values; seen.add(values[0]); bc_set_pad_full(id, ...values); };
    const {bc_set_pad_port, bc_set_keyboard, bc_set_lightgun, bc_scene_tex_id_hi} = e;
    e.bc_set_pad_port = (id, i, ...args) => { ports[i] = args; bc_set_pad_port(id, i, ...args); };
    e.bc_set_keyboard = (id, i, ...args) => { window.keyboard = [i, ...args]; bc_set_keyboard(id, i, ...args); };
    e.bc_set_lightgun = (id, i, ...args) => { window.gun = [i, ...args]; shots.add(gun.join()); bc_set_lightgun(id, i, ...args); };
    e.bc_scene_tex_id_hi = (id, i) => {
      const hi = bc_scene_tex_id_hi(id, i);
      window.hash = [hi, e.bc_scene_tex_id_lo(id, i)].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('').toUpperCase();
      return hi;
    };
    e.bc_advance = (...values) => {
      if (window.trap) { traps++; throw new WebAssembly.RuntimeError('unreachable'); }
      return bc_advance(...values);
    };
    e.bc_load_state = (...values) => {
      if (window.trapLoad) { traps++; throw new WebAssembly.RuntimeError('unreachable'); }
      return bc_load_state(...values);
    };
    e.blood_free = (...values) => { if (traps) window.freed = true; blood_free(...values); };
    return {instance: {exports: e}};
  };
  const {requestDevice} = GPUAdapter.prototype;
  GPUAdapter.prototype.requestDevice = async function (...args) {
    window.device = await requestDevice.apply(this, args);
    devices++;
    if (loseDevice) device.destroy();
    return device;
  };
}

const server = createServer((request, response) => {
  const path = request.url === '/' ? '/index.html' : request.url;
  if (path === '/harness.html') {
    response.setHeader('content-type', 'text/html');
    return response.end(`<body><script type="module">import * as D from './display.js'; import {bindOutput} from './output.js'; (${harness})(D, bindOutput); window.ready = true;</script>`);
  }
  try {
    const body = readFileSync(join(root, path));
    response.setHeader('content-type', types[extname(path)] ?? 'application/octet-stream');
    response.end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = mkdtempSync(join(tmpdir(), 'bloodcast-web-'));
const chrome = spawn(binary, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
  '--no-first-run', '--enable-unsafe-webgpu', '--mute-audio', 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
let failures = 0;
try {
  const port = await new Promise((resolve, reject) => {
    let log = '';
    chrome.stderr.on('data', data => {
      log += data;
      const match = log.match(/DevTools listening on ws:\/\/[^:]+:(\d+)/);
      if (match) resolve(match[1]);
    });
    chrome.on('error', reject);
    chrome.on('exit', () => reject(new Error('Chrome exited\n' + log)));
  });
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(resolve => { socket.onopen = resolve; });
  const waiting = new Map();
  let serial = 0;
  socket.onmessage = ({data}) => {
    const {id, error, result} = JSON.parse(data);
    if (!id) return;
    const [resolve, reject] = waiting.get(id);
    waiting.delete(id);
    if (error) reject(new Error(error.message)); else resolve(result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++serial, [resolve, reject]);
    socket.send(JSON.stringify({id: serial, method, params}));
  });
  async function run(expression) {
    const {result, exceptionDetails: bad} = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (bad) throw new Error(bad.exception?.description ?? bad.text);
    return result.value;
  }
  async function until(expression) {
    for (let i = 0; i < 100; i++) {
      if (await run(expression).catch(() => false)) return true;
      await sleep(50);
    }
    return false;
  }
  function check(name, ok, detail) {
    if (ok) return;
    failures++;
    console.error('FAIL', name, JSON.stringify(detail));
  }

  await send('Page.enable');
  await send('Page.navigate', {url: origin + '/harness.html'});
  if (!await until('window.ready')) throw new Error('The harness did not load');
  async function scene(name, source, points, want) {
    const got = await run(`scene(${source}, ${JSON.stringify(points)})`);
    check(name, want ? got?.every((p, i) => p.every((v, k) => Math.abs(v - want[i][k]) <= 1)) : got === null, got);
  }
  const black = [0, 0, 0], red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255], crimson = [220, 20, 60];
  const [R, G, B] = ['[1,0,0,1]', '[0,1,0,1]', '[0,0,1,1]'];
  await scene('empty scene', '{calls: [], bg: 0xff102030}', [[5, 5]], [[48, 32, 16]]);
  await scene('incomplete triangle uses software', `{calls: [{v: quad(0,0,640,480,1,${R}).slice(0,4)}]}`, [[5, 5]], null);
  await scene('greater reciprocal W is nearer', `{calls: [{v: quad(0,0,640,480,1,${R})},
    {v: quad(0,0,320,480,.5,${G})}, {v: quad(320,0,640,480,2,${B})}]}`, [[100, 100], [500, 100]], [red, blue]);
  await scene('user clip', `{calls: [{v: quad(0,0,640,480,1,${R}), pcw: 0x20000, clip: [32,32,64,64]},
    {v: quad(0,0,640,480,1,${G}), pcw: 0x30000, clip: [32,32,640,480]}]}`,
    [[31, 31], [32, 32], [63, 63], [64, 64]], [green, red, red, black]);
  await scene('culling', `{threshold: 100, calls: [{v: quad(0,0,320,480,1,${R}), isp: 0xd0000000},
    {v: quad(320,0,640,480,1,${G}), isp: 0xd8000000}, {v: quad(320,0,328,8,1,${G}), isp: 0xc8000000}]}`,
    [[100, 100], [500, 100], [321, 1]], [red, black, black]);
  await scene('broken triangles', `{calls: [{v: quad(NaN,0,640,480,1,${R})}, {v: quad(0,0,640,480,Infinity,${R})},
    {v: quad(0,0,640,480,-1,${R})}, {v: quad(-1e30,-1e30,1e30,1e30,1,${R})}, {v: quad(0,0,9,9,1,${G})}]}`,
    [[100, 100], [4, 4]], [black, green]);
  await scene('alpha blend', '{bg: 0xffff0000, calls: [{list: 2, tsp: tsp(4,5), v: quad(0,0,640,480,1,[1,0,0,.5])}]}',
    [[5, 5]], [[128, 0, 127]]);
  await scene('punch-through', `{calls: [{list: 4, ref: 128, tsp: 0x100000, v: quad(0,0,320,480,1,[1,0,0,.5])},
    {list: 4, ref: 127, tsp: 0x100000, v: quad(320,0,640,480,1,[1,0,0,.5])}]}`, [[5, 5], [500, 5]], [black, red]);
  await scene('raw reciprocal W, fog interval endpoints and saturation', `{fogRam: 0x00ffff, density: .5,
    fogTable: {0: 0xff00, 16: 0x10f0, 127: 0x00ff}, calls: [
      {v: quad(0,0,128,128,4,${R}).map(v => { if (v[0]) v[2] = 8; return v; })},
      {v: quad(128,0,256,128,1,${R})}, {v: quad(256,0,384,128,1024,${R})}]}`,
    [[0, 5], [7, 5], [150, 5], [300, 5]], [[225, 30, 30], [29, 226, 226], [0, 255, 255], [0, 255, 255]]);
  await scene('mode 3 supplies the base before modulation', `{fogRam: 0x00ffff, density: .5, fogTable: {16: 0x8080},
    textures: [{id: 2, w: 1, h: 1, rgba: [255,0,255,136]}],
    calls: [{list: 2, tex: 0, pcw: 8, tsp: tsp(4,5,0xc000c0), v: quad(0,0,128,128,4,${R})}]}`,
    [[5, 5]], [[0, 0, 68]]);
  const white = 'textures: [{id: 3, w: 1, h: 1, rgba: [255,255,255,255]}]';
  await scene('perspective vertex fog, disabled fog and missing offset bit', `{${white}, fogVert: 0x00ff00,
    calls: [1,2,1].map((mode,i) => ({tex: 0, pcw: i === 2 ? 10 : 14, tsp: (mode << 22) | 0xc0,
      v: quad(0,128*i,128,128*i+128,1,${R}).map(v => { if (v[0]) { v[2] = 4; v[12] = 1; } return v; })}))}`,
    [[32, 5], [32, 133], [32, 261]], [[108, 147, 0], red, red]);
  await scene('clamp after offset, before vertex fog and punch-through', `{${white}, fogVert: 0xffff00,
    clampMin: 0x60000020, clampMax: 0xa08040ff, calls: [
      {tex: 0, pcw: 12, tsp: 0x7000c0, v: quad(0,0,128,128,1,${R},undefined,[0,1,0,.5])},
      {list: 4, ref: 80, tsp: 0xb00000, v: quad(128,0,256,128,1,[1,0,0,0])},
      {list: 4, ref: 192, tsp: 0xb00000, v: quad(256,0,384,128,1,${R})}]}`,
    [[5, 5], [150, 5], [300, 5]], [[192, 160, 16], [128, 0, 32], black]);
  await scene('decal, modulate, decal-alpha and modulate-alpha', `{
    textures: [{id: 4, w: 1, h: 1, rgba: [255,255,255,136]}],
    calls: [0,1,2,3].map(i => ({list: 2, tex: 0, pcw: 8, tsp: tsp(4,5,0x800000 | (i << 6)),
      v: quad(128*i,0,128*i+128,128,1,[1,0,0,96/255])}))}`,
    [[5, 5], [150, 5], [300, 5], [400, 5]], [[136, 136, 136], [136, 0, 0], [96, 51, 51], [51, 0, 0]]);
  await scene('modifier volumes', `{shadow: 0x180, calls: [{v: quad(0,0,640,480,1,[1,1,1,1]), pcw: 128},
    {v: quad(320,240,640,480,2,[1,1,1,1])}, {list: 1, isp: 0, v: quad(0,0,640,240,1.5,${R})},
    {list: 1, isp: 0, v: quad(320,240,640,480,3,${R})}]}`,
    [[5, 5], [5, 300], [500, 300]], [[128, 128, 128], [255, 255, 255], [255, 255, 255]]);
  for (const translucent of [false, true]) {
    const pair = await run(`dualParity([${[...dualGuest(translucent)]}])`);
    check(`dual-volume ${translucent ? 'translucent' : 'opaque'} software parity`,
      pair.modes.join() === '1,2,0' && pair.cpu.join() === [[0, translucent ? 128 : 255, 0], red].join()
      && pair.gpu.join() === pair.cpu.join(), pair);
  }
  await scene('dual punch-through uses receiver Z, independent of single-shadow enable', `{autosort:1,calls:[
    ...[1,2].map(mode=>({mode,list:4,pcw:192,v:quad(0,0,640,480,2,mode===1?${R}:${G})})),
    {list:1,isp:0,v:quad(0,0,320,480,3,${B})}, {list:1,isp:0,v:quad(320,0,640,480,1,${B})},
    {list:2,tsp:tsp(1,0),v:quad(300,0,340,480,4,${B})}]}`, [[5,5],[320,5],[500,5]], [green,blue,red]);
  await scene('dual layers use independent depths and masks', `{autosort:1,shadow:0x180,calls:[
    ...[1,3].flatMap(z=>[1,2].map(mode=>({mode,list:2,pcw:192,isp:0xc4000000,tsp:tsp(4,5),
      v:quad(0,0,640,480,z,mode===1?[1,0,0,.5]:[0,1,0,.5])}))),
    {list:3,isp:0x20000000,v:quad(0,0,640,480,2,${B})},
    {list:3,isp:0x40000000,v:quad(0,0,320,480,2,${B})}]}`, [[5,5],[500,5]], [[192,0,0],[128,64,0]]);
  for (const [name, calls] of [
    ['unknown stencil mode', '[{mode:3}]'], ['modifier with a stencil mode', '[{mode:1},{mode:2},{mode:1,list:1}]'],
    ['inside half without its outside half', '[{mode:1},{mode:2},{mode:2}]'], ['leading inside half', '[{mode:2}]'],
    ['pathological replays', `[...Array.from({length:800},()=>[{mode:1},{mode:2}]).flat(),
      ...Array.from({length:60},()=>({list:1,isp:0x20000000}))]`],
  ]) {
    await scene(name + ' uses software', `{calls:${calls}.map(c=>({...c,v:quad(0,0,32,32,1,${R})}))}`, [[5, 5]], null);
  }
  await scene('many pairs stay on the GPU and leave ordinary draws alone', `{shadow:0x180,calls:[
    ...Array.from({length:300},(_,i)=>[1,2].map(mode=>({mode,pcw:192,v:quad(i,0,i+1,480,1,mode===1?${R}:${G})}))).flat(),
    {v:quad(300,0,400,480,1,${B})}, {pcw:128,v:quad(400,0,640,480,1,[1,1,1,1])},
    ...Array.from({length:30},(_,i)=>({list:1,isp:0x20000000,v:quad(i*20,0,i*20+10,480,2,${R})}))]}`,
    [[5,5],[15,5],[285,5],[295,5],[305,5],[405,5],[415,5]], [green,red,green,red,blue,[128,128,128],[255,255,255]]);
  await scene('secondary accumulation', `{bg: 0xff0000ff, calls: [
    {list: 2, tsp: tsp(1,0,0x1000000), v: quad(0,0,640,480,1,[0,1,0,.5])},
    {list: 2, tsp: tsp(4,5,0x2000000), v: quad(0,0,320,480,1,[0,0,0,1])}]}`, [[5, 5], [500, 5]], [[127, 128, 0], red]);
  await scene('accumulation feedback uses software', `{calls: [
    {list: 2, tsp: tsp(1,0,0x3000000), v: quad(0,0,640,480,1,${R})}]}`, [[5, 5]], null);
  await scene('wireframe', `{wire: 1, calls: [{v: quad(0,0,320,480,1,[0,0,0,1])}, {v: quad(640,0,320,480,1,[0,0,0,1])}]}`,
    [[100, 0], [500, 0], [100, 100]], [crimson, [0, 255, 255], black]);
  await scene('wireframe over additive blending', `{wire: 1, bg: 0xff808080, calls: [
    {list: 2, tsp: tsp(1,1), v: quad(0,0,640,480,1,[0,0,.2,.5])}]}`, [[100, 0], [100, 100]], [crimson, [128, 128, 179]]);
  const texture = 'textures: [{id: 1, w: 2, h: 1, rgba: [255,0,0,255,0,0,255,255]}]';
  await scene('repeat, mirror and clamp', `{${texture}, calls: [0, 0x40000, 0x50000].map((tsp, i) => (
    {tex: 0, tsp, v: quad(0, i * 100, 400, i * 100 + 100, 1, [1,1,1,1], [0,0,2,1])}))}`,
    [[250, 50], [350, 50], [250, 150], [350, 150], [250, 250], [350, 250]], [red, blue, blue, red, blue, blue]);
  await scene('widescreen inset at 2x', `{w: 1708, h: 960, inset: 107, calls: [{v: quad(0,0,640,480,1,${R})}]}`,
    [[213, 5], [214, 5], [1493, 5], [1494, 5]], [black, red, red, black]);
  await scene('bump S,R and K1/K2/K3/Q including ignore-alpha and vertex fog', `{
    fogVert: 0xff0000, textures: [{id: 5, w: 4, h: 1, bump: 1, rgba: [0,0,0,255, 128,0,0,255, 255,0,0,255, 0,255,0,255]}],
    calls: [{tex: 0, pcw: 12, list: 2, tsp: tsp(4,5,0x480040), v: quad(0,0,400,100,1,[0,1,0,1],undefined,[.5,.25,0,.125])}]}`,
    [[50, 5], [150, 5], [250, 5], [350, 5]], [[0,96,0],[0,167,0],[0,159,0],[0,96,0]]);
  const mip = `textures: [{id: 6, w: 4, h: 4, levels: 3,
    rgba: [...Array(16).fill([255,0,0,255]).flat(), ...Array(4).fill([0,255,0,255]).flat(), 0,0,255,255]}]`;
  await scene('full chain, adjustment and point LOD', `{${mip}, calls: [0,2,4,8].map((adjust,i) =>
    ({tex:0, adjust, v:quad(i*100,0,i*100+100,100,1,${R},[0,0,50,0])}))}`,
    [[5,5],[105,5],[205,5],[305,5]], [red,red,green,blue]);
  await scene('per-pixel quotient rule across a single quad', `{${mip}, calls: [
    {tex:0, v:quad(0,0,4,4,1,${R},[0,0,2,0]).map(v=>{if(v[0]) v[2]=4; return v;})}]}`,
    [[0,0],[1,0],[2,0]], [blue,red,red]);
  await scene('trilinear A+B, pass B only and punch-through', `{${mip}, calls: [
    {tex:0, tsp:0x4000, v:quad(0,0,100,100,1,${R},[0,0,37.5,0])},
    {tex:0, list:4, tsp:0x6000, v:quad(200,0,300,100,1,${R},[0,0,37.5,0])},
    {tex:0, list:2, tsp:tsp(1,1,0x6000), v:quad(0,0,200,100,1,${R},[0,0,75,0])}]}`,
    [[5,5],[105,5],[205,5]], [[127,128,0],[0,128,0],red]);
  const crossing = `[
    {v:quad(300,0,340,480,5,${G})},
    {list:2, isp:0xc4000000, tsp:tsp(4,5), v:quad(0,0,640,480,1,[1,0,0,.5]).map(v=>{if (v[0]) v[2]=3; return v;})},
    {list:2, isp:0xc4000000, tsp:tsp(4,5), v:quad(0,0,640,480,2,[0,0,1,.5])}]`;
  await scene('per-pixel autosort and opaque rejection', `{autosort:1,calls:${crossing}}`,
    [[50,5],[320,5],[590,5]], [[64,0,128],green,[128,0,64]]);
  await scene('presorted stays in submission order', `{calls:${crossing}}`, [[590,5]], [[64,0,128]]);
  await scene('no fragment storage keeps direct hardware blending', `{noStorage:true,autosort:1,calls:${crossing}}`,
    [[590,5]], [[64,0,128]]);
  await scene('autosort with opaque modifier volume depth', `{autosort:1,shadow:0x180,calls:[
    {v:quad(0,0,640,480,1,${R}),pcw:128}, {list:1,isp:0,v:quad(0,0,640,480,2,${G})},
    {list:2,tsp:tsp(1,0),v:quad(0,0,320,480,2,${B})}]}`, [[5,5],[405,5]], [blue,[128,0,0]]);
  await scene('coplanar surfaces in a merged draw keep primitive order', `{autosort:1,calls:[
    {list:2,tsp:tsp(1,0),v:[...quad(0,0,640,480,1,${B}),...quad(0,0,640,480,1,${G}),...quad(0,0,640,480,1,${R})]}]}`,
    [[50,5],[590,450]], [red,red]);
  await scene('overflow replays the entire frame', `{autosort:1,calls:[...${crossing},
    ...Array.from({length:17},(_,i)=>({list:2,isp:0xc4000000,tsp:tsp(1,0),v:quad(0,0,10,10,3,i===16?${G}:${R})}))]}`,
    [[5,5],[590,5]], [green,[64,0,128]]);
  const feedback = `[
    {list:2,tsp:tsp(1,0,0x1000000),v:quad(0,0,200,100,1,[0,.25,0,1])},
    {list:2,tsp:tsp(1,1,0x3000000),v:quad(0,0,100,100,2,${R})},
    {list:2,tsp:tsp(1,0,0x2000000),v:quad(0,0,200,100,3,${R})}]`;
  await scene('sorted secondary accumulation and feedback', `{autosort:1,calls:${feedback}}`,
    [[50,50],[150,50]], [[0,128,0],[0,64,0]]);
  await scene('feedback during overflow replay', `{autosort:1,calls:[...${feedback},
    ...Array.from({length:17},()=>({list:2,tsp:tsp(1,0),v:quad(0,0,10,10,4,${G})}))]}`,
    [[5,5],[50,50],[150,50]], [green,[0,128,0],[0,64,0]]);
  await scene('CRT scanlines, grille and vignette', '{crt:true,bg:0xff808080,calls:[]}',
    [[318,240],[319,240],[318,241],[0,0]], [[139,132,130],[133,138,130],[128,121,120],[121,115,113]]);
  await scene('autosort keeps translucent decals on a 24-bit receiver', `{depth24:true,autosort:1,shadow:0x180,calls:[
    ...[{pcw:128},{list:2,tsp:tsp(1,0)}].map((c,i)=>({...c,v:quad(0,0,640,480,1,i?${G}:${R}).map(v=>{if(v[0]) v[2]=3.7; return v;})})),
    {list:1,isp:0,v:quad(0,0,9,9,.5,${B})}].sort((a,b)=>(a.list??0)-(b.list??0))}`,
    Array.from({length: 40}, (_, i) => [i * 16 + 3, i * 12 + 1]), Array(40).fill(green));
  const wrong = await run('parity()');
  check('demo matches the software renderer', wrong < 0.005, wrong);

  let hook;
  async function load(loseDevice = false) {
    if (hook) await send('Page.removeScriptToEvaluateOnNewDocument', {identifier: hook});
    hook = (await send('Page.addScriptToEvaluateOnNewDocument', {source: `(${spy})(${loseDevice})`})).identifier;
    await send('Page.navigate', {url: origin});
    check('player starts', await until('document.querySelector("#status").textContent === "Running" && window.pad'));
    await sleep(100);
  }
  async function click(selector) {
    const point = await run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', {type, ...point, button: 'left', clickCount: 1});
    }
    await sleep(80);
  }
  async function key(type, code, name = code, modifiers = 0) {
    const windowsVirtualKeyCode = {Enter: 13, ArrowRight: 39}[code] ?? 0;
    const text = type === 'keyDown' && code === 'Enter' ? '\r' : undefined;
    await send('Input.dispatchKeyEvent', {type, code, key: name, modifiers, windowsVirtualKeyCode, text});
    await sleep(80);
  }
  const text = selector => run(`document.querySelector('${selector}').textContent`);
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 1300, deviceScaleFactor: 1, mobile: false});
  await load();
  await click('#reset');
  check('the first click unlocks audio', await until('document.querySelector("#sound-label").textContent === "Mute"'));
  await key('keyDown', 'Enter');
  let state = await run('[resets, pad[0]]');
  check('Enter is Start after clicking Reset', state[0] === 1 && state[1] === 0xfff7, state);
  await key('keyUp', 'Enter');
  await click('label:has([value="2"])');
  await key('keyDown', 'ArrowRight');
  state = await run('[document.querySelector("[name=scale]:checked").value, pad[0]]');
  check('arrows reach the guest after changing resolution', state[0] === '2' && state[1] === 0xff7f, state);
  await key('keyUp', 'ArrowRight');
  await key('keyDown', 'KeyZ', 'z');
  await key('keyDown', 'MetaLeft', 'Meta', 4);
  await key('keyUp', 'MetaLeft', 'Meta');
  check('Command does not strand a held key', await run('pad[0]') === 0xffff);
  await run(`seen.clear();
    for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(type, {code: 'Enter', key: 'Enter', bubbles: true}));`);
  check('a tap shorter than a frame still reaches the guest and releases', await until('seen.has(0xfff7) && pad[0] === 0xffff'));
  await run('document.querySelector("#pause").focus()');
  await key('keyDown', 'Enter');
  await key('keyUp', 'Enter');
  check('keyboard users can still press a focused button', await text('#status') === 'Paused');
  await key('keyDown', 'KeyC', 'c');
  await key('keyUp', 'KeyC', 'c');
  check('CRT uses display pixels while paused', await run(`(() => {
    const canvas = document.querySelector('#gpu'), rect = canvas.getBoundingClientRect();
    return !canvas.hidden && document.querySelector('#crt').getAttribute('aria-pressed') === 'true' &&
      canvas.width === Math.round(rect.width * devicePixelRatio) && canvas.height === Math.round(rect.height * devicePixelRatio);
  })()`));
  // The browser snaps both edges of the canvas box to device pixels. A mask
  // that is one pixel off gets resampled into bands across the picture.
  const snapped = () => run(`new Promise(resolve => {
    const canvas = document.querySelector('#gpu');
    new ResizeObserver(([entry], observer) => {
      observer.disconnect();
      const {inlineSize, blockSize} = entry.devicePixelContentBoxSize[0];
      requestAnimationFrame(() => resolve([canvas.width, canvas.height, inlineSize, blockSize]));
    }).observe(canvas, {box: 'device-pixel-content-box'});
  })`);
  const uneven = [];
  for (let width = 700; width < 1280; width += 37) {
    await send('Emulation.setDeviceMetricsOverride', {width, height: 600 + width * 7 % 500, deviceScaleFactor: 1, mobile: false});
    const size = await snapped();
    if (size[0] !== size[2] || size[1] !== size[3]) uneven.push([width, ...size]);
  }
  check('CRT mask maps one to one onto display pixels', !uneven.length, uneven);
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 1300, deviceScaleFactor: 1, mobile: false});
  await sleep(100);
  await run('document.querySelector("main").style.width = "801px"');
  await sleep(100);
  state = await snapped();
  check('CRT follows a layout change while paused', state[0] === state[2] && state[1] === state[3], state);
  await run('document.querySelector("main").style.width = ""');
  await click('#crt');
  check('CRT off restores internal resolution', await run('document.querySelector("#gpu").width === 1280'));
  await click('#quick-save');
  await click('#save-state');
  await click('#save-vmu');
  check('file downloads contain BCSS v3 and A1', await run(`(async () => {
    const load = async name => new Uint8Array(await (await fetch(downloads[name])).arrayBuffer());
    window.saved = await load('bloodcast.bcss');
    window.card = await load('A1.vmu');
    return saved.slice(0,8).join() === '66,67,83,83,3,0,0,0' && card.length === 131072;
  })()`));
  await run("card[0] = 123; upload('A1.vmu', card, '#vmu-file')");
  check('upload replaces VMU', await until('document.querySelector("#notice").textContent === "VMU A1 replaced"'));
  await click('#save-vmu');
  const cardByte = () => run("fetch(downloads['A1.vmu']).then(r => r.arrayBuffer()).then(b => new Uint8Array(b)[0])");
  check('download sees uploaded card', await cardByte() === 123);
  await click('#quick-load');
  await click('#save-vmu');
  check('quickload restores card and stays paused', await cardByte() === 0 && await text('#status') === 'Paused');
  await run("upload('test.bcss', saved, '#state-file')");
  check('state file restored', await until('document.querySelector("#notice").textContent === "State restored"'));
  await run("upload('bad.elf', new Uint8Array([1]))");
  check('invalid ELF rejected without stopping player', await until('document.querySelector("#notice").classList.contains("error")')
    && await text('#status') === 'Paused');
  await run(`upload('1ST_READ.BIN', new Uint8Array([${[...raw]}]), '#guest-file')`);
  check('file picker runs a raw Maple LCD guest', await until('document.querySelector("#lcd-status").textContent === "Live"'));
  check('LCD shows dark and light dots', await run(`(() => {
    const lcd = document.querySelector('#lcd').getContext('2d').getImageData(0,0,48,32).data;
    return lcd[0] < lcd[8] && lcd[1535*4] === lcd[0];
  })()`));
  await click('#crt');
  check('CRT also processes direct scanout', await text('#backend') === 'WebGPU');
  const demo = readFileSync(new URL('../../fixtures/kos_demo.elf', import.meta.url)).toString('base64');
  await run(`upload('demo.elf', Uint8Array.from(atob('${demo}'), c => c.charCodeAt(0)))`);
  check('drop switches to live demo ELF', await until('document.querySelector("#serial").textContent.includes("KOS Demo Ready")')
    && await text('#guest-name') === 'demo.elf' && await text('#lcd-status') === 'Idle'
    && await run('document.querySelector("#quick-load").disabled'));
  await click('#pause');
  await run('device.destroy()');
  check('a device lost while paused repaints with Canvas', await until('document.querySelector("#gpu").hidden'));
  check('the badge follows the renderer', await text('#backend') === 'Canvas');

  // Capture the actual rendered demo floor in the same task as presentation.
  // The canvas swap chain can be cleared between animation frames.
  await load();
  await click('#pause');
  await run(`window.floorPixel = () => {
    const canvas = document.querySelector('#gpu');
    const target = new OffscreenCanvas(1, 1).getContext('2d');
    document.querySelector('#hd').dispatchEvent(new Event('change'));
    target.drawImage(canvas, 320, 458, 1, 1, 0, 0, 1, 1);
    return [...target.getImageData(0, 0, 1, 1).data];
  }`);
  const beforeHD = await run('floorPixel()');
  await run("document.querySelector('#dump-tex').click()");
  check('dump names the guest PNG with the exact hash', await until('downloads[hash + ".png"]'));
  check('dump contains the decoded 16x16 base texture', await run(`(async () => {
    const png = await createImageBitmap(await (await fetch(downloads[hash + '.png'])).blob());
    const ctx = new OffscreenCanvas(16, 16).getContext('2d');
    ctx.drawImage(png, 0, 0);
    return png.width === 16 && png.height === 16 && ctx.getImageData(0,0,1,1).data.join() === '255,93,123,255';
  })()`));
  await run(`(async () => {
    const canvas = new OffscreenCanvas(128, 64), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 128, 64);
    window.hdFile = await canvas.convertToBlob();
    upload(hash.toLowerCase() + '.PNG', hdFile, '#png-file');
  })()`);
  check('HD PNG loaded', await until('document.querySelector("#notice").textContent.includes("Loaded 1 HD")'));
  const afterHD = await run('floorPixel()');
  check('HD green replaces actual GPU floor', await text('#backend') === 'WebGPU' && beforeHD[0] > 0 &&
    afterHD[0] === 0 && afterHD[1] > 200 && afterHD[2] === 0, {beforeHD, afterHD});
  state = await run('[levels, mips, af]');
  check('128x64 HD created eight levels, seven GPU blits and 16x AF', state[0] === 8 && state[1] === 7 && state[2] > 0, state);
  await run(`document.querySelector('#hd').click()`);
  check('HD off restores original pixels', (await run('floorPixel()')).join() === beforeHD.join());
  await run(`document.querySelector('#hd').click(); upload(hash + '.png', hdFile.slice(0, 28))`);
  check('truncated PNG refused without replacing a good image', await until('document.querySelector("#notice").classList.contains("error")')
    && (await run('floorPixel()')).join() === afterHD.join() && await text('#status') === 'Paused');
  await run(`(async () => {
    const header = await hdFile.slice(0, 24).arrayBuffer();
    const view = new DataView(header);
    view.setUint32(16, 8192);
    view.setUint32(20, 8192);
    const original = window.createImageBitmap;
    window.attempted = false;
    window.createImageBitmap = (...args) => { attempted = true; return original(...args); };
    files({[hash + '.png']: header, 'no-hash.png': hdFile}, '#pack-file');
  })()`);
  check('reject over-budget chains and bad filenames before decoding', await until('document.querySelector("#notice").textContent.includes("Skipped 2")')
    && await run('!attempted') && (await run('floorPixel()')).join() === afterHD.join());
  await run('device.destroy()');
  check('device loss kept the HD source while Canvas took over', await until('document.querySelector("#gpu").hidden && document.querySelector("#hd").disabled'));
  check('new device repopulated the chain while paused', await until('mips === 14 && !document.querySelector("#gpu").hidden')
    && (await run('floorPixel()')).join() === afterHD.join());
  // A mipless guest has D=0 in this scene. Minifying a high-frequency
  // replacement must still reach neutral-bias mip levels, not alias level 0.
  await run(`(async () => {
    const canvas = new OffscreenCanvas(1024, 1024), ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(1024, 1024);
    const words = new Uint32Array(pixels.data.buffer);
    for (let i = 0; i < words.length; i++) words[i] = (i ^ (i >> 10)) & 1 ? 0xff0000ff : 0xffff0000;
    ctx.putImageData(pixels, 0, 0);
    upload(hash + '.png', await canvas.convertToBlob());
  })()`);
  check('checkerboard drop reached the full 1024 chain', await until('levels === 11'));
  state = await run('floorPixel()');
  check('mipless guest ignores unset D and samples the minified purple checkerboard',
    state[0] >= 110 && state[0] <= 131 && state[1] === 0 && Math.abs(state[0] - state[2]) <= 2, state);
  // Any PNG shape gets a complete chain with no validation error, which
  // would drop to Canvas.
  for (const [w, h, count] of [[1, 1, 1], [300, 200, 9], [1024, 512, 11], [7, 1000, 10]]) {
    await run(`(async () => {
      const canvas = new OffscreenCanvas(${w}, ${h}), ctx = canvas.getContext('2d');
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(0, 0, ${w}, ${h});
      levels = 0;
      upload(hash + '.png', await canvas.convertToBlob());
    })()`);
    check(`${w}x${h} HD texture`, await until(`levels === ${count}`) && (await run('floorPixel()')).join() === afterHD.join()
      && await text('#backend') === 'WebGPU', await run('levels'));
  }
  await click('#pause');

  // Observe actual File.slice calls, including post-boot BIOS DMA.
  const asBlob = data => `Uint8Array.from(atob('${data.toString('base64')}'), c => c.charCodeAt(0))`;
  const set = Object.entries(gdiSet()).map(([name, bytes]) => JSON.stringify(name) + ':' + asBlob(bytes));
  await run(`files({${set.join(',')}}, '#guest-file')`);
  const streamed = name => until(`document.querySelector('#guest-name').textContent === '${name}' &&
    document.querySelector('#serial').textContent === 'OK'`);
  check('GDI picker boot and two-sector DMA', await streamed('demo.gdi'), await text('#notice'));
  check('GDI slices use the offset, 2352 stride and only requested sectors', await run(`(() => {
    const reads = trackReads.filter(r => r[0] === 'track 01.bin');
    return reads.length === 6 && reads.every(r => r[2] === 2352) && reads.at(-1)[1] === 13 + 22 * 2352;
  })()`));
  // Reset while a read is about to fail, then put the media back.
  await run(`badRead = 13 + 21 * 2352; trackReads.length = 0; document.querySelector('#guest-name').textContent = '';
    files({${set.join(',')}, '._demo.gdi': new Uint8Array(4096)}, '#folder-file')`);
  check('Finder sidecars do not hide the disc', await until('trackReads.some(r => r[0] === "track 01.bin" && r[1] >= badRead)'), await text('#notice'));
  await run("window.resets = 0; document.querySelector('#reset').click()");
  check('a failed read does not cancel Reset', await until('resets === 1'));
  check('a failed read pauses with its reason', await until(`document.querySelector('#status').textContent === 'Paused' &&
    document.querySelector('#notice').textContent === 'Media removed'`), [await text('#status'), await text('#notice')]);
  await run('badRead = 0');
  await click('#pause');
  check('playback resumes at the same sector', await streamed('demo.gdi'), await text('#notice'));
  await run(`upload('demo.chd', ${asBlob(chdImage())})`);
  check('CHD drop, session adjustment, DMA and pregap', await streamed('demo.chd'), await text('#notice'));
  check('three compressed hunks for the entire CHD session', await run("trackReads.filter(r => r[0] === 'demo.chd' && r[1] >= 2048).length === 3"));
  for (const [name, bytes] of [['broken.chd', Buffer.alloc(128)], ['broken.gdi', Buffer.from('1\n1 0 4 2048 missing.bin 0')]]) {
    await run(`upload('${name}', ${asBlob(bytes)})`);
    check(name + ' leaves running stream intact', await until('document.querySelector("#notice").classList.contains("error")') &&
      await text('#guest-name') === 'demo.chd' && await text('#status') === 'Running', await text('#notice'));
  }
  await click('#reset');
  check('streams reset after rejected media', await streamed('demo.chd'));

  await run(`(() => {
    window.vibes = [];
    const pads = Array.from({length: 4}, (_, i) => ({
      id: 'Pad ' + i, axes: [0,0], mapping: 'standard',
      buttons: Array.from({length: 16}, (_, j) => ({pressed: j === i, value: j === 6 ? (i + 1) / 4 : 0})),
      vibrationActuator: {playEffect(type, options) { vibes.push({type, i, ...options}); return Promise.resolve('complete'); }},
    }));
    window.pads = pads;
    navigator.getGamepads = () => pads;
  })()`);
  check('four pads map independently', await until('ports.map(p=>p[0]).join() === "65531,65533,64511,65023" && ports.map(p=>p[1]).join() === "64,128,191,255"'), await run('ports'));
  await run(`upload('motors.bin', ${asBlob(mapleGuest(false, true))})`);
  check('guest Maple commands drive four dual-rumble actuators', await until(`[0,1,2,3].every(i => vibes.some(v =>
    v.i === i && v.type === 'dual-rumble' && v.duration > 0 && v.strongMagnitude === Math.floor(255 * (i+1) / 7) / 255 && v.weakMagnitude > 0))`), await run('vibes.slice(0,4)'));
  check('reset stops the motors at once', await run(`(() => {
    vibes.length = 0;
    document.querySelector('#reset').click();
    return vibes.length === 4 && vibes.every(v => !v.duration);
  })()`), await run('vibes'));
  await until('[0,1,2,3].every(i => vibes.some(v => v.i === i && v.duration))');
  await click('#pause');
  check('pause cancels all four effects', await run('vibes.slice(-4).length === 4 && vibes.slice(-4).every(v => !v.duration && !v.strongMagnitude && !v.weakMagnitude)'));
  await run('[pads[0], pads[2]] = [null, null]');
  check('a disconnect leaves the other pads on their ports', await until('ports.map(p => p[0]).join() === "65535,65533,65535,65023"'), await run('ports'));
  await run("pads.push({id: 'Late', axes: [], buttons: [{pressed: true}]}, {id: 'Odd', connected: true, axes: [0,0], buttons: [{}, {pressed: true}], vibrationActuator: {}})");
  check('new pads fill the free ports, with no or partial haptics', await until('ports.map(p => p[0]).join() === "65531,65533,65533,65023"')
    && await text('#status') === 'Paused', await run('ports'));
  await run('pads.length = 0');
  await run(`for (const [i, mode] of [[1,2],[2,3]]) {
    const port = document.querySelector('#port-' + i);
    port.selectedIndex = mode;
    port.dispatchEvent(new Event('change'));
  }`);
  await key('keyDown', 'ShiftLeft', 'Shift', 8);
  await key('keyDown', 'KeyC', 'C', 8);
  check('keyboard mode captures HID and suppresses the CRT shortcut', await run(`keyboard.join() === '1,2,6,0,0,0,0,0' &&
    document.querySelector('#crt').getAttribute('aria-pressed') === 'false'`), await run('keyboard'));
  await key('keyUp', 'KeyC', 'C');
  await key('keyUp', 'ShiftLeft', 'Shift');
  const aim = await run(`(() => {
    const r = document.querySelector('.video canvas:not([hidden])').getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
  })()`);
  await send('Input.dispatchMouseEvent', {type: 'mousePressed', ...aim, button: 'left', buttons: 1, clickCount: 1});
  check('lightgun trigger and 640x480 aim', await until('gun[0] === 2 && gun[1] === 65531 && Math.abs(gun[2]-320) <= 1 && Math.abs(gun[3]-240) <= 1 && !gun[4]'), await run('gun'));
  await send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...aim, button: 'left', clickCount: 1});
  await key('keyDown', 'KeyB', 'b');
  await run("window.dispatchEvent(new Event('blur'))");
  check('losing focus releases keys and the trigger', await until("keyboard.slice(1).every(k => !k) && gun[1] === 65535 && gun[4] === 1"), await run('[keyboard, gun]'));
  await key('keyUp', 'KeyB', 'b');
  await run(`Object.defineProperty(navigator, 'platform', {value: 'MacIntel', configurable: true});
    window.dispatchEvent(new KeyboardEvent('keydown', {code: 'CapsLock', key: 'CapsLock'}))`);
  check('a Mac Caps Lock press ends without a keyup', await until('keyboard[2] === 57') && await until('keyboard[2] === 0'), await run('keyboard'));
  // The 4:3 game sits in the middle of a 16:9 picture.
  await run("document.querySelector('#wide').click()");
  const spot = (x, y) => run(`(() => {
    const canvas = document.querySelector('.video canvas:not([hidden])'), r = canvas.getBoundingClientRect(), scale = r.height / 480;
    const at = {clientX: r.x + r.width / 2 + (${x} - 320) * scale, clientY: r.y + (${y} + .5) * scale, pointerId: 1, bubbles: true};
    shots.clear();
    canvas.dispatchEvent(new PointerEvent('pointerdown', {...at, buttons: 1}));
    canvas.dispatchEvent(new PointerEvent('pointerup', {...at, buttons: 0}));
    return Math.abs(r.width / r.height - 854 / 480) < .02;
  })()`);
  check('a tap at a 16:9 position fires once at its 4:3 coordinate', await spot(100, 50) &&
    await until("[...shots].some(s => /^2,65531,(99|100|101),(49|50|51),0$/.test(s)) && gun[1] === 65535"), await run('[...shots]'));
  check('the widescreen margin is offscreen', await spot(-60, 50) && await until("[...shots].some(s => /^2,65531,.*,1$/.test(s))"), await run('[...shots]'));
  await run(`document.querySelector('#wide').click();
    for (const [i, mode] of [[0,3],[1,1],[2,1]]) {
      const port = document.querySelector('#port-' + i);
      port.selectedIndex = mode;
      port.dispatchEvent(new Event('change'));
    }`);
  await key('keyDown', 'Enter');
  check('Start works on a gun in port 1', await until('gun[0] === 0 && gun[1] === 0xfff7'), await run('gun'));
  await key('keyUp', 'Enter');
  await run(`const port = document.querySelector('#port-0');
    port.selectedIndex = 1;
    port.dispatchEvent(new Event('change'));`)

  await run(`(() => {
    const bios = new Uint8Array(2097152);
    bios.set([${[...firmware().subarray(0,20)]}]);
    files({'dc_boot.bin': bios, 'dc_flash.bin': new Uint8Array(131072).fill(87)});
  })()`);
  check('firmware drop boots through the flash-mapped reset vector', await until(`document.querySelector('#serial').textContent === 'W' &&
    document.querySelector('#status').textContent === 'Guest halted' && !document.querySelector('#boot-bios').disabled`));
  await run("upload('dc_boot.bin', new Uint8Array(123))");
  check('wrong BIOS size gives a notice', await until('document.querySelector("#notice").textContent.includes("2048 KiB")'));

  // KOS permutation for a 256-byte input. The DMA descriptor lives
  // in block 1, making it observable if the player skips descrambling.
  const padded = Buffer.alloc(256);
  raw.copy(padded);
  const scrambled = Buffer.concat([0, 5, 3, 7, 4, 1, 6, 2].map(i => padded.subarray(i * 32, i * 32 + 32)));
  await run(`document.querySelector('#scrambled').checked = true; upload('1ST_READ.BIN', ${asBlob(scrambled)})`);
  check('scrambled BIN drop after firmware boot still writes the real VMU LCD',
    await until('document.querySelector("#lcd-status").textContent === "Live"'));

  await load(true);
  check('a device lost during startup uses Canvas', await text('#backend') === 'Canvas');
  await load();
  check('WebGPU is active', await text('#backend') === 'WebGPU');
  await run('void device.createBuffer({size: 4, usage: 0xffffff})');
  check('a GPU error releases the device', await until('Promise.race([device.lost, new Promise(resolve => setTimeout(resolve, 50))])'));
  check('a GPU error falls back to Canvas', await until('document.querySelector("#gpu").hidden'));

  await load();
  await run('brittle = true');
  await sleep(2600);
  check('a GPU that always fails is not recovered in a loop', await run('devices') === 2 && await text('#backend') === 'Canvas'
    && await text('#status') === 'Running', await run('devices'));
  await run('brittle = false');
  await click('#retry-gpu');
  check('Retry WebGPU still recovers', await until("document.querySelector('#backend').textContent === 'WebGPU'"));

  await load();
  await run('window.trap = true');
  check('a Wasm trap stops the player', await until('document.querySelector("#status").textContent === "Stopped"'));
  await sleep(200);
  check('a trapped instance is never called again', await run('traps') === 1);
  await click('#pause');
  check('Restart recovers from a trap', await until('document.querySelector("#status").textContent === "Running"'));
  await run("trapLoad = true; upload('test.bcss', new Uint8Array(8), '#state-file')");
  check('a trap while loading a file stops the player', await until('document.querySelector("#status").textContent === "Stopped"'));
  check('a trap skips the cleanup of the abandoned instance', await run('traps === 1 && !window.freed && document.querySelector(".files").disabled'));
  await click('#pause');
  check('Restart recovers from a trapped load', await until('document.querySelector("#status").textContent === "Running"'));
  await send('Emulation.setDeviceMetricsOverride', {width: 844, height: 390, deviceScaleFactor: 1, mobile: false});
  await run("document.querySelector('.ports').open = true");
  state = await run('[document.querySelector("#gpu").getBoundingClientRect().height, document.documentElement.scrollWidth]');
  check('a landscape phone fits the whole picture', state[0] <= 390 && state[1] <= 844, state);
  for (const width of [320, 360]) {
    await send('Emulation.setDeviceMetricsOverride', {width, height: 780, deviceScaleFactor: 2, mobile: true});
    state = await run(`[document.documentElement, ...document.querySelectorAll('.files, .ports, .pack, aside section, .row, .mapping, .controls')].map(el =>
      [el.className, el.scrollWidth, el.clientWidth])`);
    check(width + ' px screen keeps all controls and LCD inside the panel', state[0][1] <= width &&
      state.every(([,w,c]) => w <= c), state);
  }
  socket.close();
} finally {
  chrome.removeAllListeners('exit');
  const exited = new Promise(resolve => chrome.on('exit', resolve));
  if (chrome.kill()) await exited;
  server.closeAllConnections();
  server.close();
  rmSync(profile, {recursive: true, force: true, maxRetries: 5});
}
if (failures) process.exit(1);
console.log('WebGPU HD pixels, 16x AF, device recovery, CHD/GDI DMA, 4-pad rumble, HID, lightgun, dual-volume parity, bump, mip, trilinear, OIT, overflow, CRT, LCD, files, input, device loss and trap recovery passed');
