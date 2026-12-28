// USB HID keyboard page. Browser codes refer to physical positions
// independently of the host's language and modifier state.
const usage = new Map();
function keys(first, codes) {
  codes.forEach((code, i) => usage.set(code, first + i));
}
keys(4, Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', c => 'Key' + c));
keys(30, Array.from('1234567890', c => 'Digit' + c));
keys(40, ['Enter','Escape','Backspace','Tab','Space','Minus','Equal','BracketLeft','BracketRight','Backslash',
  'IntlHash','Semicolon','Quote','Backquote','Comma','Period','Slash','CapsLock']);
keys(58, Array.from({length: 12}, (_, i) => 'F' + (i + 1)));
keys(70, ['PrintScreen','ScrollLock','Pause','Insert','Home','PageUp','Delete','End','PageDown',
  'ArrowRight','ArrowLeft','ArrowDown','ArrowUp','NumLock','NumpadDivide','NumpadMultiply','NumpadSubtract',
  'NumpadAdd','NumpadEnter','Numpad1','Numpad2','Numpad3','Numpad4','Numpad5','Numpad6','Numpad7',
  'Numpad8','Numpad9','Numpad0','NumpadDecimal','IntlBackslash','ContextMenu']);
keys(224, ['ControlLeft','ShiftLeft','AltLeft','MetaLeft','ControlRight','ShiftRight','AltRight','MetaRight']);

export function peripherals() {
  const video = document.querySelector('.video');
  const ports = Array.from({length: 4}, (_, i) => {
    const row = document.createElement('label'), select = document.createElement('select');
    row.className = 'row';
    row.textContent = 'Port ' + (i + 1);
    select.id = 'port-' + i;
    for (const name of ['None', 'Controller', 'Keyboard', 'Lightgun']) select.add(new Option(name));
    select.selectedIndex = 1;
    row.append(select);
    document.querySelector('#ports').append(row);
    return select;
  });
  const held = new Set();
  // Buttons (active low), X, Y and offscreen. A tap can begin and end between
  // two polls, so hold each shot long enough for the guest to see it.
  let shot, fired, until;
  function release() {
    shot = [65535, 0, 0, 1];
    until = 0;
  }
  release();
  const has = kind => ports.some(p => p.selectedIndex === kind);
  for (const select of ports) select.addEventListener('change', () => {
    held.clear();
    release();
    video.classList.toggle('aim', has(3));
  });
  // macOS reports Caps Lock as keydown when it turns on and keyup when it
  // turns off. The guest expects a complete press for either.
  function lock(e) {
    if (e.code !== 'CapsLock' || !/^Mac/.test(navigator.platform)) return false;
    held.add(usage.get(e.code));
    setTimeout(() => held.delete(usage.get(e.code)), 100);
    return true;
  }
  window.addEventListener('keydown', e => {
    if (!has(2) || !usage.has(e.code) || e.target.matches?.('select,input,button,summary')) return;
    if (!lock(e)) held.add(usage.get(e.code));
    if (!e.metaKey) e.preventDefault();
  }, true);
  window.addEventListener('keyup', e => {
    if (e.key === 'Meta') held.clear();
    else if (!has(2) || !lock(e)) held.delete(usage.get(e.code));
  });
  function aim(event) {
    if (!has(3)) return;
    const canvas = video.querySelector('canvas:not([hidden])');
    const r = canvas.getBoundingClientRect();
    const wide = document.querySelector('#wide').checked;
    const logical = wide ? 854 : 640;
    const scale = Math.min(r.width / logical, r.height / 480);
    const x = Math.floor((event.clientX - r.left - r.width / 2) / scale + 320);
    const y = Math.floor((event.clientY - r.top - r.height / 2) / scale + 240);
    const off = x < 0 || y < 0 || x >= 640 || y >= 480 || (event.buttons & 2);
    shot = [event.buttons & 3 ? 0xfffb : 0xffff, x, y, Number(Boolean(off))];
    if (event.type === 'pointerdown') {
      fired = shot;
      until = performance.now() + 50;
      event.preventDefault();
      video.setPointerCapture(event.pointerId);
    }
  }
  for (const type of ['pointermove', 'pointerdown', 'pointerup']) video.addEventListener(type, aim);
  video.onpointercancel = release;
  video.onpointerleave = () => { shot = [65535, 0, 0, 1]; };
  video.oncontextmenu = event => { if (has(3)) event.preventDefault(); };
  window.addEventListener('blur', () => { held.clear(); release(); });
  return (e, id, port, buttons) => {
    const kind = ports[port].selectedIndex;
    e.bc_set_port_device(id, port, kind);
    if (kind === 2) {
      let modifiers = 0;
      const codes = [];
      for (const key of held) {
        if (key >= 224) modifiers |= 1 << (key - 224);
        else if (codes.length < 6) codes.push(key);
      }
      while (codes.length < 6) codes.push(0);
      e.bc_set_keyboard(id, port, modifiers, ...codes);
    } else if (kind === 3) {
      // The gun has its own D-pad, B and Start, needed to join a game.
      const [trigger, ...at] = performance.now() < until ? fired : shot;
      e.bc_set_lightgun(id, port, trigger & ~(buttons & 0xfe), ...at);
    }
    return kind === 1;
  };
}

export function haptics() {
  const active = new Map();
  const toggle = document.querySelector('#rumble');
  function effect(motor, strength, frequency) {
    // A browser may block haptics independently of Gamepad access.
    try {
      const result = !strength && motor.reset ? motor.reset() : motor.playEffect('dual-rumble', {
        duration: strength ? 130 : 0, strongMagnitude: strength,
        weakMagnitude: strength * Math.min(1, frequency / 60),
      });
      result?.catch(() => {});
    } catch { /* Disconnected or unsupported actuator. */ }
  }
  function stop(port) {
    const previous = active.get(port);
    if (previous) effect(previous.motor, 0, 0);
    active.delete(port);
  }
  function silence() { for (const port of active.keys()) stop(port); }
  window.addEventListener('pagehide', silence);
  toggle.addEventListener('change', silence);
  function poll(e, id, port, pad, paused) {
    e.bc_set_rumble_enabled(id, port, Number(toggle.checked));
    const motor = pad?.vibrationActuator;
    const state = !paused && toggle.checked && motor?.playEffect && e.bc_get_rumble(id, port);
    const previous = active.get(port);
    if (previous && (motor !== previous.motor || !(state & 1))) stop(port);
    if (!(state & 1)) return;
    const now = performance.now();
    if (motor === previous?.motor && previous.state === state && now < previous.next) return;
    effect(motor, ((state >>> 8) & 255) / 255, (state >>> 16) & 255);
    active.set(port, {motor, state, next: now + 80});
  }
  return {poll, silence};
}
