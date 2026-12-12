// Homepage bootstrap: pick a renderer, feed it images and layout, run the loop.
//
//   /            WebGPU if available, else WebGL2, else static images
//   /?gl         force the WebGL2 build
//   /?static     no GPU rendering
//   /?debug      log renderer decisions to the console

const V = 27; // cache-buster for the wasm/js imports; bump on deploy
const CLIPS_V = 2; // bump when the video clips change (their cache key)
const params = new URLSearchParams(location.search);
const debug = params.has('debug');
const log = (...a) => { if (debug) console.log('[home]', ...a); };

const root = document.documentElement;
const hero = document.querySelector('.hero');
const panels = [...document.querySelectorAll('.panel')];
const rows = [...document.querySelectorAll('.index a')];
const blurb = document.querySelector('.blurb');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const experiments = rows.map((a, i) => ({
  slot: i,
  slug: a.dataset.slug,
  href: a.getAttribute('href'),
  n: a.querySelector('.n').textContent,
  title: a.querySelector('.t').textContent,
  descHTML: a.querySelector('.d').innerHTML,
  focus: (a.dataset.focus || '0.5,0.5').split(',').map(Number),
  img: `/home/img/${a.dataset.slug}.png`,
  video: a.hasAttribute('data-video') ? `/home/video/${a.dataset.slug}.mp4?v=${CLIPS_V}` : null,
}));
const bySlug = Object.fromEntries(experiments.map((e) => [e.slug, e]));

// Which experiment each panel shows (0 = glyph, 1 = halftone).
const showing = panels.map((p) => bySlug[p.dataset.slug]);
let press = null;

// Narrow portrait screens show only the glyph figure (see home.css), so the
// description, index highlight and carousel follow panel 0 there; otherwise
// they follow the halftone panel.
const solo = matchMedia('(max-width: 760px) and (orientation: portrait)');
const featured = () => (solo.matches ? 0 : 1);

// On portrait phones the one visible panel alternates between glyph mode and
// halftone each time its carousel wraps round to the first experiment.
let soloHalftone = false;
function setSoloHalftone(on) {
  soloHalftone = on;
  press?.set_halftone(0, on);
  const img = panels[0].querySelector('img');
  img.alt = `${showing[0].title}, rendered as ${on ? 'a halftone print' : 'CP437 characters'}`;
}

function syncFeatured() {
  if (!solo.matches && soloHalftone) setSoloHalftone(false);
  const exp = showing[featured()];
  blurb.innerHTML = exp.descHTML;
  rows.forEach((r) => r.setAttribute('aria-current', String(r.dataset.slug === exp.slug)));
}

function setPanel(i, exp, instant = false) {
  if (!exp || showing[i] === exp) return;
  if (showing[i]?.video) leaving.set(showing[i], performance.now() + FADE_MS);
  showing[i] = exp;
  const p = panels[i];
  p.href = exp.href;
  p.dataset.slug = exp.slug;
  p.querySelector('.caption-n').textContent = `fig.${exp.n}`;
  p.querySelector('.caption-t').textContent = exp.title;
  const img = p.querySelector('img');
  img.src = exp.img;
  img.alt = `${exp.title}, rendered as ${i === 0 && !soloHalftone ? 'CP437 characters' : 'a halftone print'}`;
  if (i === featured()) syncFeatured();
  press?.show(i, exp.slot, instant || reducedMotion.matches);
  startClip(exp);
}

// Hover/focus an index row → it takes over the featured panel.
for (const r of rows) {
  const go = () => setPanel(featured(), bySlug[r.dataset.slug]);
  r.addEventListener('mouseenter', go);
  r.addEventListener('focus', go);
}
syncFeatured();
solo.addEventListener('change', syncFeatured);

// Carousel: each visible panel cross-fades to its next experiment every 8.75 s
// (wrapping round); the two panels are staggered by half that and never show the
// same experiment. A panel holds still only while a mouse rests on it, so it
// can be clicked; touches and the index list don't pause anything.
const ROTATE_MS = 8750; // 5 s × 1.75
const held = [false, false];
panels.forEach((p, i) => {
  p.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') held[i] = true; });
  p.addEventListener('pointerleave', () => { held[i] = false; });
});
// The experiment panel i moves to next: the following one, skipping the
// one the other (visible) panel shows.
function nextFor(i) {
  const other = solo.matches ? null : showing[1 - i];
  const cur = experiments.indexOf(showing[i]);
  for (let k = 1; k <= experiments.length; k++) {
    const next = experiments[(cur + k) % experiments.length];
    if (next !== other) return next;
  }
  return null;
}
let turn = 0;
setInterval(() => {
  const i = turn++ % 2;
  if (held[i] || document.hidden || reducedMotion.matches) return;
  if (i === 1 && solo.matches) return; // halftone hidden
  const next = nextFor(i);
  if (solo.matches && experiments.indexOf(next) <= experiments.indexOf(showing[i])) {
    setSoloHalftone(!soloHalftone); // wrapped round: switch mode
  }
  setPanel(i, next);
}, ROTATE_MS / 2);

// Light/dark toggle. The CSS swaps the page palette and blend mode (multiply
// ↔ screen); the renderer swaps to the reversed shader palette.
const toggle = document.querySelector('.theme-toggle');
const isDark = () => root.classList.contains('dark');
toggle.setAttribute('aria-pressed', String(isDark()));
toggle.addEventListener('click', () => {
  const dark = !isDark();
  root.classList.toggle('dark', dark);
  toggle.setAttribute('aria-pressed', String(dark));
  try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch (e) {}
  press?.set_dark(dark);
});

// ── Video sources ─────────────────────────────────────────────────────────
//
// Experiments with data-video have a short greyscale loop (capture/ in the
// source repo). Each plays in a hidden, muted, inline <video>; the renderer
// copies new frames into the experiment's texture, so the clip goes through
// the same cross-fade and shaders as the stills. The still image (the clip's
// poster frame) stays as the texture until the first frame arrives, and is
// all that's shown when video can't autoplay (e.g. iOS Low Power Mode),
// with reduced motion, or in static mode.
const FADE_MS = 2200; // ≥ the renderer's cross-fade
const videoBox = Object.assign(document.createElement('div'), { ariaHidden: 'true' });
videoBox.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
document.body.append(videoBox);
let videoActive = false; // renderer running and hero on screen
const leaving = new Map(); // exp → time its fade-out ends

// Clips are downloaded once, whole, and played from a blob URL, so restarts
// and loops never touch the network. They're also kept in Cache Storage
// (secure contexts only) so later visits don't download them again; caches
// for older CLIPS_V versions are deleted.
const CLIP_CACHE = `home-clips-v${CLIPS_V}`;
if (window.caches) {
  caches.keys().then((ks) => ks.filter((k) => k.startsWith('home-clips-') && k !== CLIP_CACHE)
    .forEach((k) => caches.delete(k))).catch(() => {});
}

async function fetchClip(url) {
  let res = null;
  try {
    if (window.caches) {
      const cache = await caches.open(CLIP_CACHE);
      res = await cache.match(url);
      if (!res) {
        res = await fetch(url);
        if (res.ok) await cache.put(url, res.clone());
      }
    }
  } catch (e) { log('clip cache', e); res = null; }
  if (!res) res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return URL.createObjectURL(await res.blob());
}

function clip(exp) {
  if (!exp.video || exp.blocked) return null;
  if (!exp.el) {
    const v = document.createElement('video');
    Object.assign(v, { muted: true, loop: true, playsInline: true, preload: 'auto', disablePictureInPicture: true });
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    videoBox.append(v);
    exp.el = v;
    exp.fresh = false;
    exp.ready = false;
    if (v.requestVideoFrameCallback) {
      const onFrame = () => { exp.fresh = true; v.requestVideoFrameCallback(onFrame); };
      v.requestVideoFrameCallback(onFrame);
    }
    fetchClip(exp.video).then((url) => {
      v.src = url;
      exp.ready = true;
      log('clip ready', exp.slug);
      syncVideos();
    }).catch((e) => { log('clip failed', exp.slug, e); exp.blocked = true; });
  }
  return exp.el;
}

// Restart a clip from its first frame when a panel switches to it. The
// outgoing clip keeps playing through the cross-fade (see `leaving`), and
// the next clip for each panel is already buffered at its first frame, so
// both are in motion for the whole fade.
function startClip(exp) {
  const v = clip(exp);
  if (v && exp.ready) { try { v.currentTime = 0; } catch (e) {} }
  showing.forEach((e) => leaving.delete(e));
  syncVideos();
}

// Fetch each visible panel's next clip ahead of its turn.
function preloadNext() {
  if (!videoActive || reducedMotion.matches) return;
  for (const i of solo.matches ? [0] : [0, 1]) {
    const exp = nextFor(i);
    if (exp && !showing.includes(exp)) clip(exp);
  }
}

function wanted(exp) {
  return showing.includes(exp) || (leaving.get(exp) ?? 0) > performance.now();
}

function syncVideos() {
  preloadNext();
  for (const exp of experiments) {
    const v = exp.el;
    if (!v && !(videoActive && showing.includes(exp))) continue;
    const want = videoActive && !reducedMotion.matches && wanted(exp);
    const el = want ? clip(exp) : v;
    if (!el || !exp.ready) continue;
    if (want && el.paused) {
      el.play().catch((e) => {
        log('video', exp.slug, e.name);
        if (e.name === 'NotAllowedError') exp.blocked = true; // e.g. iOS Low Power Mode
      });
    } else if (!want && !el.paused) {
      el.pause();
    }
  }
}

// How video frames reach the GPU. Most browsers copy straight from the
// <video>; Firefox's WebGPU only accepts images and canvases as a copy
// source (a TypeError), so there each frame is drawn into a 2D canvas first
// (~0.5-1 ms a frame, so only where needed). Probed once on a throwaway
// device; the WebGL2 path always copies from the video.
let directVideoCopy = true;

async function probeVideoCopy(adapter) {
  try {
    const dev = await adapter.requestDevice();
    const texture = dev.createTexture({
      size: [1, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    let ok = true;
    try {
      dev.queue.copyExternalImageToTexture({ source: document.createElement('video') }, { texture }, [1, 1]);
    } catch (e) {
      ok = !(e instanceof TypeError); // an empty video may also throw, but not a TypeError
    }
    dev.destroy();
    return ok;
  } catch (e) {
    return false;
  }
}

// Draw the clip's current frame into its own 2D canvas (the Firefox path).
function frameCanvas(exp) {
  const v = exp.el;
  const w = v.videoWidth, h = v.videoHeight;
  if (!w || !h || v.readyState < 2) return null;
  if (!exp.canvas) {
    exp.canvas = document.createElement('canvas');
    exp.ctx = exp.canvas.getContext('2d', { alpha: false });
  }
  if (exp.canvas.width !== w) exp.canvas.width = w;
  if (exp.canvas.height !== h) exp.canvas.height = h;
  exp.ctx.drawImage(v, 0, 0, w, h);
  return exp.canvas;
}

function uploadVideos() {
  for (const exp of experiments) {
    const v = exp.el;
    if (!v || !exp.ready || v.paused || !wanted(exp)) continue;
    if (v.requestVideoFrameCallback && !exp.fresh) continue;
    const done = directVideoCopy
      ? press.upload_video(exp.slot, v)
      : ((c) => !!c && press.upload_canvas(exp.slot, c))(frameCanvas(exp));
    if (done) exp.fresh = false;
  }
}

// ── GPU renderer ──────────────────────────────────────────────────────────

async function luminance(url) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob);
  const c = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(bmp.width, bmp.height)
    : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const luma = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0; i < luma.length; i++) luma[i] = rgba[i * 4];
  return { w: bmp.width, h: bmp.height, luma };
}

async function load(variant, canvas) {
  const mod = await import(`/home/pkg/home_${variant}.js?v=${V}`);
  await mod.default({ module_or_path: `/home/pkg/home_${variant}_bg.wasm?v=${V}` });
  return guard(await mod.start(canvas));
}

// If any renderer call throws, the wasm object is left borrowed and every
// later call would fail ("recursive use of an object"), so stop rendering
// and fall back to the static images instead.
function guard(p) {
  return new Proxy(p, {
    get(target, key) {
      const val = Reflect.get(target, key);
      if (typeof val !== 'function') return val;
      return (...args) => {
        try { return val.apply(target, args); } catch (e) { console.error('[home] renderer error', e); goStatic(e); return undefined; }
      };
    },
  });
}

function freshCanvas(old) {
  // A canvas that has had a webgpu context can't get a webgl2 one.
  const c = old.cloneNode(false);
  old.replaceWith(c);
  return c;
}

async function pickRenderer() {
  let canvas = hero.querySelector('.hero-gl');
  sizeCanvas(canvas, 4096);
  if (!params.has('gl') && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        directVideoCopy = await probeVideoCopy(adapter);
        log('video copy:', directVideoCopy ? 'direct' : 'via canvas');
        const p = await load('gpu', canvas);
        log('renderer: webgpu', p.backend());
        return { p, canvas, maxDim: 4096 };
      }
    } catch (e) {
      log('webgpu failed, trying webgl2', e);
      canvas = freshCanvas(canvas);
    }
  }
  directVideoCopy = true; // WebGL2 uploads a <video> directly everywhere
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) throw new Error('no webgl2');
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  sizeCanvas(canvas, 2048);
  const p = await load('gl', canvas);
  log('renderer: webgl2', p.backend());
  return { p, canvas, maxDim: 2048 };
}

// Backing size: CSS size × DPR (≤ 2), scaled down to fit the device limit.
// The canvas bleeds a little past the hero (home.css); rects are relative
// to the canvas itself.
function sizeCanvas(canvas, maxDim) {
  const r = canvas.getBoundingClientRect();
  let dpr = Math.min(devicePixelRatio || 1, 2);
  dpr = Math.min(dpr, maxDim / Math.max(r.width, r.height, 1));
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  return { r, dpr };
}

function layout(canvas, maxDim) {
  const { r, dpr } = sizeCanvas(canvas, maxDim);
  const rects = new Float32Array(8);
  panels.forEach((p, i) => {
    const pr = p.querySelector('.plate').getBoundingClientRect();
    rects.set([(pr.left - r.left) * dpr, (pr.top - r.top) * dpr, pr.width * dpr, pr.height * dpr], i * 4);
  });
  press.set_layout(canvas.width, canvas.height, dpr, rects);
}

function goStatic(why) {
  log('static:', why);
  root.classList.remove('gl-ready');
  root.classList.add('static');
  press = null;
  videoActive = false;
  syncVideos();
}

// A slot that never gets a source: the renderer samples white there.
const BLANK_SLOT = 255;

async function main() {
  if (params.has('static') || navigator.connection?.saveData) return goStatic('requested');
  let canvas, maxDim;
  try {
    ({ p: press, canvas, maxDim } = await pickRenderer());
  } catch (e) {
    return goStatic(e);
  }

  // Initial load: both panels start on a blank (white) source, which prints
  // as nothing in either theme, so the page first looks empty. Each panel
  // then cross-fades in from blank as soon as its own image is ready, with
  // the same cross-fade the carousel uses. Only on this first load.
  const upload = async (exp) => {
    try {
      const { w, h, luma } = await luminance(exp.img);
      press?.add_source(exp.slot, w, h, luma, exp.focus[0], exp.focus[1]);
    } catch (e) { log('image', exp.slug, e); }
  };
  press.set_dark(isDark());
  press.set_halftone(0, soloHalftone);
  showing.forEach((_, i) => press.show(i, BLANK_SLOT, true));
  showing.forEach((exp, i) => upload(exp).then(() => {
    if (press && showing[i] === exp) press.show(i, exp.slot, reducedMotion.matches);
  }));
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  idle(() => experiments.filter((e) => !showing.includes(e)).forEach(upload));

  layout(canvas, maxDim);
  new ResizeObserver(() => press && layout(canvas, maxDim)).observe(hero);

  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(hero);
  const activity = () => {
    const on = visible && !document.hidden && !!press;
    if (on !== videoActive) { videoActive = on; syncVideos(); }
  };
  document.addEventListener('visibilitychange', activity);
  reducedMotion.addEventListener('change', syncVideos);
  setInterval(syncVideos, 1000); // let fade-outs expire

  const t0 = performance.now();
  const frame = (now) => {
    if (!press) return;
    if (press.failed()) return goStatic('gpu error');
    activity();
    if (visible) {
      uploadVideos();
      const t = reducedMotion.matches ? 0 : (now - t0) / 1000;
      if (press.render(t) && !root.classList.contains('gl-ready')) root.classList.add('gl-ready');
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main();
