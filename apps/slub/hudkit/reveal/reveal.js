/* Copied from hud-kit/web/reveal/reveal.js by hud-kit bin/sync-into. Edit it there, then run it again. */
/* hud-kit web/reveal: an icon that slides open to show its name, holds a moment, and slides back to the icon alone.
   For the model icon in Slub Code's composer; anything with an icon and a name can use it. Two parts:

   The slide: markup (`.hk-reveal > .rv-icon + .rv-clip > .rv-label > span`) toggled by the `rv-open` class. One width
   transition per reveal, nothing animates at rest. The label stays in the DOM, so the name is always readable by
   assistive tech whether or not it shows.

   The controller owns WHEN. Triggers that arm and fire once:
     arrive()    window gained focus, the user arrived on a thread, clicked into the text box, first keystroke in it
     leave()     window lost focus, or the user went to another thread or view: re-arms
     navigate()  leave() then arrive() when the window has focus (a thread switch)
   After one reveal fires from any arrive(), the others stay quiet until leave(). Hover is separate: hover(true)
   always reveals, stays open while hovered, and slides back one hold after the pointer leaves. A reveal in progress is
   never restarted by another trigger.

   HUDReveal.controller({show, hide, outMs, holdMs, isFocused, armed}) → {arrive, leave, navigate, hover, state, destroy}
     the rules only, no DOM; outMs/holdMs are numbers or getters; isFocused() says whether the window has focus;
     armed:false starts it already used up (a host that remounts hands over state().armed so a remount is not an arrival)
   HUDReveal.make({icon, label, hover, input, prefix}) → {el, set({icon,label}), ctl, destroy}   builds the markup
   HUDReveal.bind(el, {hover, input, inputMatch, win, prefix, armed}) → {ctl, arrive, leave, navigate, destroy}     wires markup you rendered
     hover  element whose pointer-over / keyboard focus counts as hover (default el). Touch never hovers.
     input  element, array or getter whose pointer-down, focus-in and first key arrive() (the composer text box);
            with inputMatch (a selector) it may be a container, and only events from inside a match count, so an
            editor that re-renders its own element still works
     win    the window to watch for focus and blur (default window)

   Looks: none; colour, font and size come from the host. Knobs: HUDReveal.KNOBS; HUDReveal.tune(t, prefix).
   Edit mode: the timings and gap in the panel. */
(function () {
  var KNOBS = {
    outMs:  { v: 200,  min: 0, max: 1500, step: 10,   kind: 'panel', note: 'How long the name takes to slide out, in ms.' },
    holdMs: { v: 1600, min: 0, max: 8000, step: 100,  kind: 'panel', note: 'How long the name stays out once it has slid out (and after the pointer leaves), in ms.' },
    backMs: { v: 200,  min: 0, max: 1500, step: 10,   kind: 'panel', note: 'How long the name takes to slide back in, in ms.' },
    ease:   { v: 1,    min: 0, max: 1,    step: 0.05, kind: 'panel', note: 'Curve of both slides, the same going out and coming back: 0 is even speed, 1 is the standard ease-in-out (gentle start and finish, no long tail).' },
    fadeMs: { v: 150,  min: 0, max: 800,  step: 10,   kind: 'panel', note: 'With reduced motion on, how long the name takes to fade in or out, in ms.' },
    gap:    { v: 6,    min: 0, max: 16,   step: 1,    kind: 'panel', note: 'Space between the icon and the name, in CSS px.' }
  };
  var live = [];
  var MODIFIERS = { Shift: 1, Meta: 1, Control: 1, Alt: 1, AltGraph: 1, CapsLock: 1, Fn: 1, FnLock: 1, OS: 1 };

  // 0 = even speed, 1 = the standard symmetric ease-in-out (.42,0,.58,1); the points slide between those two curves.
  function easeCss(s) {
    function mix(a, b) { return +(a + (b - a) * s).toFixed(3); }
    return 'cubic-bezier(' + [mix(.33, .42), mix(.33, 0), mix(.67, .58), mix(.67, 1)].join(',') + ')';
  }
  function knobsFor(pre) {
    var K = {};
    Object.keys(KNOBS).forEach(function (k) { K[k] = KNOBS[k].v; });
    live.forEach(function (x) { if (x.pre == pre) Object.assign(K, x.K); });
    return K;
  }
  function vars(el, K, ease) {
    el.style.setProperty('--rv-out', K.outMs + 'ms'); el.style.setProperty('--rv-back', K.backMs + 'ms');
    el.style.setProperty('--rv-fade', K.fadeMs + 'ms'); el.style.setProperty('--rv-gap', K.gap + 'px');
    el.style.setProperty('--rv-ease', ease || easeCss(K.ease));
  }
  function num(v) { return typeof v == 'function' ? v() : v; }

  // The rules, with no DOM: when a reveal fires, when it ends, and what re-arms it.
  function controller(o) {
    var armed = o.armed !== false, open = false, hovered = false, timer = 0, gone = false;
    function stop() { clearTimeout(timer); timer = 0; }
    function openNow() { if (open || gone) return false; open = true; o.show(); return true; }
    function closeNow() { stop(); if (!open) return; open = false; o.hide(); }
    // The hold starts once the name is fully out.
    function holdThenClose(ms) { stop(); timer = setTimeout(function () { timer = 0; if (!hovered) closeNow(); }, ms); }
    var api = {
      arrive: function () {
        if (!armed || gone) return false;
        armed = false;
        if (!openNow()) return false;
        holdThenClose(num(o.outMs) + num(o.holdMs));
        return true;
      },
      leave: function () { armed = true; },
      navigate: function () { armed = true; return o.isFocused && !o.isFocused() ? false : api.arrive(); },
      hover: function (on) {
        on = !!on;
        if (on == hovered || gone) return;
        hovered = on;
        if (on) { stop(); openNow(); }
        else if (open) holdThenClose(num(o.holdMs));
      },
      state: function () { return { armed: armed, open: open, hovered: hovered }; },
      destroy: function () { gone = true; stop(); }
    };
    return api;
  }

  function isTouch(e) { return e.pointerType == 'touch'; }

  function bind(el, o) {
    o = o || {};
    var pre = o.prefix || 'reveal.', K = knobsFor(pre), win = o.win || window, doc = el.ownerDocument || document;
    var inst = { pre: pre, K: K, els: [el], ease: o.ease };
    live.push(inst);
    vars(el, K, o.ease);
    el.classList.add('hk-reveal');
    var host = o.hover || el, pointerIn = false, keyIn = false, off = [], edit = null;
    function on(t, ev, fn, opt) { t.addEventListener(ev, fn, opt); off.push(function () { t.removeEventListener(ev, fn, opt); }); }

    var ctl = controller({
      show: function () { el.classList.add('rv-open'); el.dataset.open = 'true'; },
      hide: function () { el.classList.remove('rv-open'); el.dataset.open = 'false'; },
      outMs: function () { return inst.K.outMs; },
      holdMs: function () { return inst.K.holdMs; },
      isFocused: function () { return doc.hasFocus ? doc.hasFocus() : true; },
      armed: o.armed
    });
    el.dataset.open = 'false';

    function hovering() { ctl.hover(pointerIn || keyIn); }
    on(host, 'pointerenter', function (e) { if (isTouch(e)) return; pointerIn = true; hovering(); });
    on(host, 'pointerleave', function (e) { if (isTouch(e)) return; pointerIn = false; hovering(); });
    // Keyboard focus on the host counts as hover; a mouse click's focus does not.
    on(host, 'focusin', function (e) { var vis = false; try { vis = e.target.matches(':focus-visible'); } catch (_) {} if (vis) { keyIn = true; hovering(); } });
    on(host, 'focusout', function () { if (keyIn) { keyIn = false; hovering(); } });

    on(win, 'focus', function () { ctl.arrive(); });
    on(win, 'blur', function () { ctl.leave(); });

    function inputs() { var i = num(o.input); return !i ? [] : Array.isArray(i) ? i : [i]; }
    var inputOn = [];
    function wireInputs() {
      inputs().forEach(function (t) {
        if (!t || inputOn.indexOf(t) >= 0) return;
        inputOn.push(t);
        function hit(e) { return !o.inputMatch || !!(e.target && e.target.closest && e.target.closest(o.inputMatch)); }
        on(t, 'pointerdown', function (e) { if (hit(e)) ctl.arrive(); });
        on(t, 'focusin', function (e) { if (hit(e)) ctl.arrive(); });
        on(t, 'keydown', function (e) { if (hit(e) && !MODIFIERS[e.key]) ctl.arrive(); });
      });
    }
    wireInputs();

    function tuneOne(k) { return function (v) { var t = {}; t[pre + k] = v; tune(t, pre); }; }
    function editOn() {
      if (edit || !window.EDIT || !EDIT.piece || !el.isConnected) return;
      edit = EDIT.piece(el, { name: o.name || 'Reveal', knobs: ['outMs', 'holdMs', 'backMs', 'gap'].map(function (k) {
        return { key: pre + k, label: { outMs: 'Slide out', holdMs: 'Hold', backMs: 'Slide back', gap: 'Gap to the name' }[k], handle: 'none', apply: tuneOne(k) };
      }) });
    }
    addEventListener('hudkit-edit-ready', editOn);
    requestAnimationFrame(editOn);

    return {
      el: el, ctl: ctl, knobs: K, wireInputs: wireInputs,
      arrive: ctl.arrive, leave: ctl.leave, navigate: ctl.navigate, hover: ctl.hover, state: ctl.state,
      destroy: function () {
        ctl.destroy(); off.forEach(function (f) { f(); }); removeEventListener('hudkit-edit-ready', editOn);
        if (edit) edit.remove();
        live = live.filter(function (x) { return x !== inst; });
      }
    };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function iconHTML(ic) {
    ic = ic == null ? '' : String(ic);
    if (/^\s*<svg/i.test(ic)) return ic;
    if (ic[0] == '#') return '<svg aria-hidden="true" width="100%" height="100%"><use href="' + esc(ic) + '"/></svg>';
    if (/^(https?:|data:|\/|\.\/)/.test(ic)) return '<img alt="" width="100%" height="100%" src="' + esc(ic) + '">';
    return '<b>' + esc(ic.slice(0, 2)) + '</b>';
  }

  function make(o) {
    o = o || {};
    var el = document.createElement('span');
    el.innerHTML = '<span class="rv-icon" aria-hidden="true"></span><span class="rv-clip"><span class="rv-label"><span></span></span></span>';
    var ic = el.querySelector('.rv-icon'), lab = el.querySelector('.rv-label > span');
    function set(p) {
      p = p || {};
      if ('icon' in p) ic.innerHTML = iconHTML(p.icon);
      if ('label' in p) lab.textContent = p.label || '';
    }
    set({ icon: o.icon, label: o.label });
    var b = bind(el, o);
    return { el: el, set: set, ctl: b.ctl, arrive: b.arrive, leave: b.leave, navigate: b.navigate, hover: b.hover, state: b.state, destroy: function () { b.destroy(); el.remove(); } };
  }

  function tune(t, pre) {
    if (!t) return;
    pre = pre == null ? 'reveal.' : pre;
    Object.keys(KNOBS).forEach(function (n) {
      var v = Number(t[pre + n]), d = KNOBS[n];
      if (t[pre + n] == null || !isFinite(v)) return;
      v = Math.min(d.max, Math.max(d.min, v));
      if (pre == 'reveal.') d.v = v;
      live.forEach(function (x) { if (x.pre == pre) x.K[n] = v; });
    });
    live.forEach(function (x) { if (x.pre == pre) x.els.forEach(function (e) { vars(e, x.K, x.ease); }); });
  }

  var api = { KNOBS: KNOBS, controller: controller, bind: bind, make: make, tune: tune };
  if (typeof window != 'undefined') window.HUDReveal = api;
  if (typeof globalThis != 'undefined' && typeof window == 'undefined') globalThis.HUDReveal = api;
})();
