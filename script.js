(() => {
  "use strict";

  // ---------------------------------------------------------------
  // Setup
  // ---------------------------------------------------------------
  const cfg = window.GIFT || {};
  const envCfg = cfg.envelope || {};
  const cardCfg = cfg.card || {};
  const fin = cfg.final || {};
  const layers = (cfg.layers || []).map((l) => (typeof l === "string" ? { message: l } : l));

  const $ = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const buzz = (pattern) => { try { navigator.vibrate && navigator.vibrate(pattern); } catch (_) {} };

  // Remember (on this phone only) that the card was fully scratched, so a
  // refresh shows the code straight away instead of making them redo it.
  const DONE_KEY = "gift-scratched";
  const store = {
    get: () => { try { return localStorage.getItem(DONE_KEY) === "1"; } catch (_) { return false; } },
    set: () => { try { localStorage.setItem(DONE_KEY, "1"); } catch (_) {} },
    clear: () => { try { localStorage.removeItem(DONE_KEY); } catch (_) {} },
  };
  const alreadyDone = store.get();

  const stage = $("stage");
  const envelope = $("envelope");
  const envFloat = $("envFloat");
  const envelopeWrap = $("envelopeWrap");
  const card = $("card");
  const scratchEl = $("scratch");
  const prize = $("prize");
  const cardHint = $("cardHint");
  const againBtn = $("againBtn");
  const copyBtn = $("copyBtn");

  // ---------------------------------------------------------------
  // Fill in the text from config.js
  // ---------------------------------------------------------------
  if (cfg.pageTitle) document.title = cfg.pageTitle;
  $("envTo").textContent = envCfg.to || "";
  // Keep the "To" name on a single line: start from the CSS size and shrink until it fits.
  function fitName() {
    const el = $("envTo");
    el.style.fontSize = "";
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth && size > 9) {
      size -= 0.5;
      el.style.fontSize = size + "px";
    }
  }
  fitName();
  addEventListener("resize", fitName);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitName);

  $("envFrom").textContent = envCfg.from || "";
  if (!envCfg.from) $("envFromLine").hidden = true;
  $("envSeal").textContent = envCfg.seal || "♥";
  $("tapHint").textContent = envCfg.hint || "Tap to open";
  $("cardKicker").textContent = cardCfg.kicker || "";
  $("cardTitle").textContent = cardCfg.title || "";
  cardHint.textContent = cardCfg.hint || "";

  $("prizeTitle").textContent = fin.title || "";
  $("prizeHeadline").textContent = fin.headline || "";
  $("prizeNote").textContent = fin.note || "";
  if (fin.image) {
    $("prizeImg").src = fin.image;
    $("prizeImg").hidden = false;
  }
  if (fin.code) {
    $("prizeLabel").textContent = fin.label || "";
    // A long unbroken code is shown in groups of 4 so it is readable and wraps
    // cleanly. The gaps are CSS margins, not characters: copying gives the raw code.
    const groups = /^[A-Za-z0-9]{13,}$/.test(fin.code) ? fin.code.match(/.{1,4}/g) : [fin.code];
    groups.forEach((g) => {
      const s = document.createElement("span");
      s.textContent = g;
      $("prizeCode").appendChild(s);
    });
  } else {
    $("prizeLabel").hidden = true;
    $("prizeCode").hidden = true;
    copyBtn.hidden = true;
  }

  // ---------------------------------------------------------------
  // Scratch layers
  // ---------------------------------------------------------------
  const THEMES = [
    { a: "#e3e6ea", b: "#a3abb6", ink: "#262b33" }, // silver
    { a: "#f6dc8f", b: "#c8962a", ink: "#3d2c05" }, // gold
    { a: "#f9bdc8", b: "#dd5c7b", ink: "#4a0f20" }, // rose
    { a: "#aee5d6", b: "#3a9f86", ink: "#0b3a2e" }, // mint
    { a: "#cfc0f7", b: "#775ac9", ink: "#21114b" }, // violet
    { a: "#ffcf9e", b: "#e27a2f", ink: "#4a2206" }, // orange
  ];
  const HAND = '"Caveat", "Segoe Print", "Bradley Hand", cursive';
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const CLEAR_AT = 0.55; // share of a layer that must be scratched before it falls away

  const n = layers.length;
  const canvases = [];
  let W = 0, H = 0, R = 20; // logical canvas size and brush radius
  let cols = 0, rows = 0, grid = null, gridHits = 0;
  let active = 0; // index of the layer currently on top
  let drawing = false;
  let locked = false; // true between "layer cleared" and the finger lifting
  let last = null;

  function wrapLines(ctx, text, maxW) {
    const out = [];
    String(text).split("\n").forEach((para) => {
      let line = "";
      para.split(/\s+/).filter(Boolean).forEach((word) => {
        const test = line ? line + " " + word : word;
        if (line && ctx.measureText(test).width > maxW) {
          out.push(line);
          line = word;
        } else {
          line = test;
        }
      });
      out.push(line);
    });
    return out;
  }

  // Largest font size (between max and min) at which the text fits the box.
  function fitText(ctx, text, font, maxW, maxH, maxSize, minSize, leading) {
    for (let size = maxSize; ; size -= 2) {
      ctx.font = font(size);
      const lines = wrapLines(ctx, text, maxW);
      const tooWide = lines.some((l) => ctx.measureText(l).width > maxW);
      if ((lines.length * size * leading <= maxH && !tooWide) || size <= minSize) {
        return { size, lines, lh: size * leading };
      }
    }
  }

  function paintLayer(canvas, i, dpr) {
    const t = THEMES[i % THEMES.length];
    const layer = layers[i];
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // foil base
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, t.a);
    g.addColorStop(1, t.b);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // diagonal shine
    ctx.fillStyle = "rgba(255,255,255,.17)";
    for (let x = -H; x < W + H; x += 54) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 20, 0);
      ctx.lineTo(x + 20 - H * 0.6, H);
      ctx.lineTo(x - H * 0.6, H);
      ctx.fill();
    }

    // speckle
    for (let k = 0; k < 700; k++) {
      ctx.fillStyle = k % 2 ? "rgba(255,255,255,.22)" : "rgba(0,0,0,.07)";
      ctx.fillRect(Math.random() * W, Math.random() * H, 1.4, 1.4);
    }

    // dashed frame
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = t.ink;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(11, 11, W - 22, H - 22, 10);
    else ctx.rect(11, 11, W - 22, H - 22);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = t.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // fine print along the bottom
    let smallH = 0;
    if (layer.small) {
      const s = fitText(ctx, layer.small, (px) => `italic 500 ${px}px ${SANS}`, W - 60, 40, 14, 10, 1.3);
      smallH = s.lines.length * s.lh + 10;
      ctx.globalAlpha = 0.7;
      s.lines.forEach((line, k) => {
        ctx.fillText(line, W / 2, H - 26 - (s.lines.length - 1 - k) * s.lh - s.lh / 2 + 6);
      });
      ctx.globalAlpha = 1;
    }

    // the message
    const boxTop = 26;
    const boxH = H - boxTop - 26 - smallH;
    const m = fitText(ctx, layer.message || "", (px) => `700 ${px}px ${HAND}`, W - 56, boxH, Math.round(W * 0.14), 14, 1.08);
    const startY = boxTop + boxH / 2 - ((m.lines.length - 1) * m.lh) / 2;
    m.lines.forEach((line, k) => ctx.fillText(line, W / 2, startY + k * m.lh));
  }

  function resetGrid() {
    cols = 22;
    rows = Math.max(1, Math.round((cols * H) / W));
    grid = new Uint8Array(cols * rows);
    gridHits = 0;
  }

  function buildLayers() {
    W = scratchEl.offsetWidth;
    H = scratchEl.offsetHeight;
    R = Math.max(18, W * 0.07);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    layers.forEach((_, i) => {
      const c = document.createElement("canvas");
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.zIndex = String(n - i);
      paintLayer(c, i, dpr);
      scratchEl.appendChild(c);
      canvases.push(c);
    });
    resetGrid();
    if (n <= 1) prize.classList.add("armed");
  }

  // Pointer position in the canvas's logical coordinates. Uses the live rect so
  // it stays correct if the phone is rotated or the card is mid-animation.
  function pos(e) {
    const r = scratchEl.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }

  function markGrid(x, y) {
    const cw = W / cols, ch = H / rows;
    const c0 = Math.max(0, Math.floor((x - R) / cw)), c1 = Math.min(cols - 1, Math.floor((x + R) / cw));
    const r0 = Math.max(0, Math.floor((y - R) / ch)), r1 = Math.min(rows - 1, Math.floor((y + R) / ch));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const idx = r * cols + c;
        if (grid[idx]) continue;
        const dx = (c + 0.5) * cw - x, dy = (r + 0.5) * ch - y;
        if (dx * dx + dy * dy <= R * R) {
          grid[idx] = 1;
          gridHits++;
        }
      }
    }
  }

  function scratch(a, b) {
    const ctx = canvases[active].getContext("2d");
    ctx.globalCompositeOperation = "destination-out";
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist < 0.5) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, R, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.lineWidth = R * 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const steps = Math.max(1, Math.ceil(dist / (R / 2)));
    for (let s = 0; s <= steps; s++) {
      markGrid(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
    }
    if (gridHits / grid.length >= CLEAR_AT) clearLayer();
  }

  function clearLayer() {
    const c = canvases[active];
    c.classList.add("gone");
    setTimeout(() => c.remove(), 600);
    active++;
    locked = true; // the same swipe must not start eating the next layer
    resetGrid();
    if (active === n - 1) prize.classList.add("armed");
    if (active >= n) {
      win(true);
    } else {
      buzz(25);
      if (cardCfg.counter) cardHint.textContent = cardCfg.counter.replace("{n}", active);
    }
  }

  scratchEl.addEventListener("pointerdown", (e) => {
    if (active >= n) return;
    e.preventDefault();
    try { scratchEl.setPointerCapture(e.pointerId); } catch (_) {}
    drawing = true;
    locked = false;
    last = pos(e);
    scratch(last, last);
  });

  scratchEl.addEventListener("pointermove", (e) => {
    if (!drawing || locked || active >= n) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    (events.length ? events : [e]).forEach((ev) => {
      if (locked || active >= n) return;
      const p = pos(ev);
      scratch(last, p);
      last = p;
    });
  });

  const stop = () => { drawing = false; last = null; };
  scratchEl.addEventListener("pointerup", stop);
  scratchEl.addEventListener("pointercancel", stop);

  // ---------------------------------------------------------------
  // The prize
  // ---------------------------------------------------------------
  function win(celebrate) {
    prize.classList.add("armed", "won");
    scratchEl.style.cursor = "default";
    cardHint.textContent = "";
    againBtn.hidden = false;
    store.set();
    if (celebrate) {
      prize.classList.add("pop");
      buzz([40, 60, 40, 60, 140]);
      party(true);
    } else {
      // returning visitor: the prize is already showing, but the card is still
      // inside the envelope — start the party once it is out (see openEnvelope)
      partyPending = true;
    }
  }

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(fin.code);
    } catch (_) {
      // older browsers / insecure context: select the text and use the legacy command
      const range = document.createRange();
      range.selectNodeContents($("prizeCode"));
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      try { document.execCommand("copy"); } catch (_) {}
    }
    copyBtn.textContent = "Copied ✓";
    setTimeout(() => { copyBtn.textContent = "Copy code"; }, 1800);
  });

  againBtn.addEventListener("click", () => {
    store.clear();
    location.reload();
  });

  // The party: runs for as long as the prize is on screen. Party poppers fire
  // from the two bottom corners in turn while confetti drifts down from the top.
  // It is drawn on a canvas BEHIND the card, so the code always stays readable.
  const POP_EVERY = 1500; // ms between poppers — raise for a calmer party
  let partyOn = false;
  let partyPending = false;

  function party(bigBurst) {
    if (reduceMotion || partyOn) return;
    partyOn = true;
    const c = $("confetti");
    const ctx = c.getContext("2d");
    const colors = ["#f6d36b", "#e25c63", "#7ad3bd", "#9f86e8", "#ffffff", "#ff9f6b", "#ff4f81"];
    let w = 0, h = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = innerWidth;
      h = innerHeight;
      c.width = w * dpr;
      c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    addEventListener("resize", resize);

    const GRAVITY = 0.3; // px per frame², at 60 frames a second
    const bits = [];
    const add = (x, y, vx, vy) => {
      if (bits.length >= 420) return; // keeps slow phones smooth
      bits.push({
        x, y, vx, vy,
        size: Math.random() * 7 + 5,
        rot: Math.random() * 6.28,
        vr: (Math.random() - 0.5) * 0.4,
        color: colors[(Math.random() * colors.length) | 0],
        round: Math.random() < 0.25,
      });
    };
    // One popper: a cone of confetti shot from (x, y). angle is in radians, -PI/2 = straight up.
    const pop = (x, y, angle, spread, count, power) => {
      for (let i = 0; i < count; i++) {
        const a = angle + (Math.random() - 0.5) * spread;
        const p = power * (0.4 + Math.random() * 0.6);
        add(x, y, Math.cos(a) * p, Math.sin(a) * p);
      }
    };
    const UP = -Math.PI / 2;
    // strong enough to throw confetti about three quarters of the way up the screen
    const power = () => Math.sqrt(2 * GRAVITY * h * 0.75);
    const popLeft = (count) => pop(-10, h + 10, UP + 0.42, 0.8, count, power());
    const popRight = (count) => pop(w + 10, h + 10, UP - 0.42, 0.8, count, power());

    if (bigBurst) {
      popLeft(90);
      popRight(90);
      pop(w / 2, h / 2, UP, Math.PI * 1.6, 110, power() * 0.7); // bursts out from behind the card
    }

    let leftNext = true;
    let nextPop = performance.now() + (bigBurst ? POP_EVERY : 300);
    let last = performance.now();

    (function frame(now) {
      const k = Math.min(50, now - last) / 16.67; // 1 = one 60fps frame; capped so a paused tab doesn't jump
      last = now;

      if (now >= nextPop) {
        (leftNext ? popLeft : popRight)(55);
        leftNext = !leftNext;
        nextPop = now + POP_EVERY;
      }
      if (Math.random() < 0.1 * k) add(Math.random() * w, -12, (Math.random() - 0.5) * 1.5, 1 + Math.random() * 2);

      ctx.clearRect(0, 0, w, h);
      for (let i = bits.length - 1; i >= 0; i--) {
        const p = bits[i];
        p.vy = Math.min(p.vy + GRAVITY * k, 4.2); // confetti flutters down, it doesn't plummet
        p.vx *= Math.pow(0.985, k);
        p.x += (p.vx + Math.sin(p.rot) * 0.6) * k;
        p.y += p.vy * k;
        p.rot += p.vr * k;
        if (p.y > h + 30) {
          bits.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2.4, 0, 6.28);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        }
        ctx.restore();
      }
      requestAnimationFrame(frame);
    })(last);
  }

  // ---------------------------------------------------------------
  // The envelope
  // ---------------------------------------------------------------
  let opened = false;

  async function openEnvelope() {
    if (opened) return;
    opened = true;
    envelope.disabled = true;
    const t = (ms) => wait(reduceMotion ? 0 : ms);

    // settle the idle float back to flat
    const current = getComputedStyle(envFloat).transform;
    envFloat.style.animation = "none";
    envFloat.style.transform = current;
    void envFloat.offsetWidth;
    envFloat.style.transition = "transform .3s ease";
    envFloat.style.transform = "none";
    envelope.classList.add("opening");
    stage.classList.add("opening");
    buzz(15);

    // flip over to the flap side
    envelope.classList.add("flip-out");
    await t(360);
    envelope.classList.add("show-back", "flip-in");
    envelope.classList.remove("flip-out");
    await t(560);

    // break the seal, swing the flap open
    envelope.classList.add("unsealed");
    await t(260);
    envelope.classList.add("open");
    await t(760);

    // slide the card out
    envelope.classList.add("slide");
    await t(950);

    // envelope drops away, the real card takes over
    stage.classList.add("card-in");
    card.setAttribute("aria-hidden", "false");
    await t(900);
    if (partyPending) party(false);
    envelopeWrap.hidden = true;
    envelopeWrap.style.display = "none";
  }

  envelope.addEventListener("click", openEnvelope);

  // ---------------------------------------------------------------
  // Go
  // ---------------------------------------------------------------
  async function init() {
    if (alreadyDone || n === 0) {
      active = n;
      win(false);
      return;
    }
    // wait (briefly) for the handwriting font so the layers are painted with it
    try {
      await Promise.race([document.fonts.load('700 32px "Caveat"'), wait(1500)]);
    } catch (_) {}
    buildLayers();
  }

  init();
})();
