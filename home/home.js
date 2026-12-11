// Homepage bootstrap: pick a renderer, feed it images and layout, run the loop.
//
//   /            WebGPU if available, else WebGL2, else static images
//   /?gl         force the WebGL2 build
//   /?static     no GPU rendering
//   /?debug      log renderer decisions to the console

const V = 11; // cache-buster for the wasm/js imports; bump on deploy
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

function syncFeatured() {
  const exp = showing[featured()];
  blurb.innerHTML = exp.descHTML;
  rows.forEach((r) => r.setAttribute('aria-current', String(r.dataset.slug === exp.slug)));
}

function setPanel(i, exp, instant = false) {
  if (!exp || showing[i] === exp) return;
  showing[i] = exp;
  const p = panels[i];
  p.href = exp.href;
  p.dataset.slug = exp.slug;
  p.querySelector('.caption-n').textContent = `fig.${exp.n}`;
  p.querySelector('.caption-t').textContent = exp.title;
  const img = p.querySelector('img');
  img.src = exp.img;
  img.alt = `${exp.title}, rendered as ${i === 0 ? 'CP437 characters' : 'a halftone print'}`;
  if (i === featured()) syncFeatured();
  press?.show(i, exp.slot, instant || reducedMotion.matches);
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
let turn = 0;
setInterval(() => {
  const i = turn++ % 2;
  if (held[i] || document.hidden || reducedMotion.matches) return;
  if (i === 1 && solo.matches) return; // halftone hidden
  const other = solo.matches ? null : showing[1 - i];
  const cur = experiments.indexOf(showing[i]);
  for (let k = 1; k <= experiments.length; k++) {
    const next = experiments[(cur + k) % experiments.length];
    if (next !== other) { setPanel(i, next); break; }
  }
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
  return mod.start(canvas);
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
      if (await navigator.gpu.requestAdapter()) {
        const p = await load('gpu', canvas);
        log('renderer: webgpu', p.backend());
        return { p, canvas, maxDim: 4096 };
      }
    } catch (e) {
      log('webgpu failed, trying webgl2', e);
      canvas = freshCanvas(canvas);
    }
  }
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) throw new Error('no webgl2');
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  sizeCanvas(canvas, 2048);
  const p = await load('gl', canvas);
  log('renderer: webgl2', p.backend());
  return { p, canvas, maxDim: 2048 };
}

// Backing size: CSS size × DPR (≤ 2), scaled down to fit the device limit.
function sizeCanvas(canvas, maxDim) {
  const r = hero.getBoundingClientRect();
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
  press = null;
}

async function main() {
  if (params.has('static') || navigator.connection?.saveData) return goStatic('requested');
  let canvas, maxDim;
  try {
    ({ p: press, canvas, maxDim } = await pickRenderer());
  } catch (e) {
    return goStatic(e);
  }

  // Featured images first, the rest when idle.
  const upload = async (exp) => {
    try {
      const { w, h, luma } = await luminance(exp.img);
      press?.add_source(exp.slot, w, h, luma, exp.focus[0], exp.focus[1]);
    } catch (e) { log('image', exp.slug, e); }
  };
  await Promise.all(showing.map(upload));
  if (!press) return;
  press.set_dark(isDark());
  showing.forEach((exp, i) => press.show(i, exp.slot, true));
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  idle(() => experiments.filter((e) => !showing.includes(e)).forEach(upload));

  layout(canvas, maxDim);
  new ResizeObserver(() => press && layout(canvas, maxDim)).observe(hero);

  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(hero);

  const t0 = performance.now();
  const frame = (now) => {
    if (!press) return;
    if (press.failed()) return goStatic('gpu error');
    if (visible) {
      const t = reducedMotion.matches ? 0 : (now - t0) / 1000;
      if (press.render(t) && !root.classList.contains('gl-ready')) root.classList.add('gl-ready');
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main();
