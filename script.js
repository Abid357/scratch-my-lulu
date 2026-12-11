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
      confetti();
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

  function confetti() {
    if (reduceMotion) return;
    const c = $("confetti");
    const ctx = c.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = innerWidth, h = innerHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    ctx.scale(dpr, dpr);
    const colors = ["#f6d36b", "#e25c63", "#7ad3bd", "#9f86e8", "#ffffff", "#ff9f6b"];
    const bits = Array.from({ length: 170 }, () => ({
      x: w / 2 + (Math.random() - 0.5) * w * 0.3,
      y: h * 0.5,
      vx: (Math.random() - 0.5) * 16,
      vy: -Math.random() * 17 - 4,
      size: Math.random() * 7 + 5,
      rot: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.4,
      color: colors[(Math.random() * colors.length) | 0],
    }));
    const LIFE = 4200;
    const t0 = performance.now();
    (function frame(now) {
      const age = now - t0;
      ctx.clearRect(0, 0, w, h);
      if (age > LIFE) return;
      ctx.globalAlpha = Math.min(1, (LIFE - age) / 1200);
      bits.forEach((p) => {
        p.vy += 0.36;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      });
      requestAnimationFrame(frame);
    })(t0);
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
