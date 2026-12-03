// Vanilla JS shell for the gjh-wasm `TilingSession`. No build system —
// just an ES module imported directly into the browser. The wasm bundle in
// ./pkg/ is produced by `wasm-pack build --target web` (see ../README.md).
//
// Layout: the canvas fills the whole viewport (full-page tiling); a floating
// panel in the top-left holds controls.

import init, { TilingSession } from "./pkg/gjh_wasm.js";
import { hexToRgb, minedPaletteFromQuad } from "./lib/color.js";
import { encodeState } from "./lib/url-state.js";
import { download, triggerDownload } from "./lib/download.js";
import { ZipWriter, ZipLimitError, crc32 } from "./lib/zip.js";

// Backing-store pixel ratio, capped at 2: a 3x phone screen would otherwise
// raster 2.25x the pixels of 2x for no visible gain. PNG and video export
// read the backing store, so they drop to 2x on such devices; SVG and DXF
// exports are unaffected. Pointer/world mapping is in CSS px and unchanged.
const canvasDpr = () => Math.min(window.devicePixelRatio || 1, 2);

const RESET_ZOOM = 1.0;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 6.0;

// Defaults of the colour roles. Rust owns the defaults table
// (`TilingSession.defaultState()`, gjh-engine `default_web_state`); these are
// read from it once at init and are used by the palette dice and the colour
// resets. The wasm session starts with the same values.
let DEFAULT_TILE_PALETTE = {};
const FALLBACK_TILE_COLOR = "#dcdcdc";
// Defaults of the non-star colour roles. A mined dice roll resets to these so
// a mined palette never mixes with a previously generated one.
let DEFAULT_TILE_RIBBON_FILL = "";
let DEFAULT_TILE_RIBBON_STROKE = "";
let DEFAULT_BACKGROUND = "";
// Share of dice rolls that use the seeded generator (the rest use the mined set).
const GEN_SHARE = 0.5;

// The app state. Filled at init from `defaultState()` and then from the
// permalink (`Object.assign(state, ...)`: the object is captured by closures
// and handlers and is never rebound).
const state = {};

async function main() {
  await init();

  // Surface the WASM build hash as a tiny deploy-provenance label in the
  // panel. Static method baked in at compile time by `build.rs`.
  const buildHashEl = document.getElementById("build-hash");
  if (buildHashEl) {
    try {
      buildHashEl.textContent = TilingSession.buildHash();
    } catch (_) { /* old wasm without buildHash — leave blank */ }
  }

  // Apply any state encoded in the URL hash *before* we wire up the session
  // and DOM, so dropdowns/sliders/colour pickers all start in the saved
  // state rather than briefly flashing the defaults.
  //
  // We also note whether the hash carried explicit star-colour overrides:
  // if it did, the user followed a permalink and we must not override
  // their colours with the launch randomiser. If not, we'll pick a random
  // palette once the curated palette set finishes loading.
  const defaults = JSON.parse(TilingSession.defaultState());
  DEFAULT_TILE_PALETTE = { ...defaults.tilePalette };
  DEFAULT_TILE_RIBBON_FILL = defaults.tileRibbonFill;
  DEFAULT_TILE_RIBBON_STROKE = defaults.tileRibbonStroke;
  DEFAULT_BACKGROUND = defaults.background;
  Object.assign(state, defaults);

  let hashHadStarColors = false;
  const hasHash = location.hash && location.hash.length > 1;
  if (hasHash) {
    // Rust decodes the permalink (web-compat mode), applies the rosette
    // clamps and the config-index clamp; an undecodable hash throws and is
    // treated as no hash, as before.
    try {
      const resolved = JSON.parse(TilingSession.resolveState(location.hash.slice(1)));
      Object.assign(state, resolved.state);
      hashHadStarColors = resolved.hadStarColors;
    } catch (_) { /* malformed hash; defaults, no colour overrides */ }
  }

  // On phones / coarse-pointer devices, default to a zoomed-out view so
  // more of the tiling pattern is visible at once. Only applied when the
  // user didn't bring their own zoom via a permalink hash.
  const isMobileViewport =
    window.matchMedia("(max-width: 600px)").matches ||
    window.matchMedia("(pointer: coarse)").matches;
  if (isMobileViewport && !hasHash) {
    state.zoom = 0.5;
  }

  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");

  const select = document.getElementById("config-select");
  const randomBtn = document.getElementById("random");
  const panel = document.getElementById("panel");
  const panelToggleBtn = document.getElementById("panel-toggle");
  const setPanelCollapsed = (collapsed) => {
    panel.classList.toggle("collapsed", collapsed);
    panelToggleBtn.setAttribute("aria-expanded", String(!collapsed));
    panelToggleBtn.title = collapsed ? "Expand panel" : "Collapse panel";
    panelToggleBtn.setAttribute("aria-label", collapsed ? "Expand panel" : "Collapse panel");
    // ☰ is the universal "open menu" affordance; ✕ is the universal
    // "close / minimise" affordance. Swapping the glyph makes the
    // button's purpose obvious without a text label.
    panelToggleBtn.textContent = collapsed ? "☰" : "✕";
  };
  panelToggleBtn.addEventListener("click", () => {
    setPanelCollapsed(!panel.classList.contains("collapsed"));
  });
  // Default to collapsed on small viewports / touch-primary devices so the
  // panel doesn't cover the artwork on phones. Desktop visitors still see
  // the full panel open.
  const isMobile =
    window.matchMedia("(max-width: 600px)").matches ||
    window.matchMedia("(pointer: coarse)").matches;
  if (isMobile) setPanelCollapsed(true);

  // First-touch swipe tutorial. Mobile only: if the user hasn't yet
  // touched the canvas after 5s, fade in an animated finger that swipes
  // L↔R then U↔D so they discover they can pan/drag the artwork. The
  // first canvas pointerdown dismisses it and persists the dismissal
  // (localStorage), so it never reappears on a return visit.
  const HINT_DELAY_MS = 5000;
  // Auto-hide after this much wall-clock time even if the user never
  // touches the canvas. Without this, the looping finger animation would
  // run forever on a stale tab, and the `pointerdown` listener would
  // linger indefinitely — bad for both battery and memory.
  const HINT_AUTO_DISMISS_MS = 20000;
  const HINT_STORAGE_KEY = "gjhTilingSwipeHintSeen";
  const swipeHint = document.getElementById("swipe-hint");
  const hintAlreadySeen = () => {
    try { return localStorage.getItem(HINT_STORAGE_KEY) === "1"; }
    catch (_) { return false; }
  };
  let hintShowTimer = null;
  let hintAutoDismissTimer = null;
  const stage = document.getElementById("stage");
  const dismissSwipeHint = () => {
    if (hintShowTimer !== null) {
      clearTimeout(hintShowTimer);
      hintShowTimer = null;
    }
    if (hintAutoDismissTimer !== null) {
      clearTimeout(hintAutoDismissTimer);
      hintAutoDismissTimer = null;
    }
    // Drop the pointerdown handler too — `once: true` removes it on
    // first fire but auto-dismissal needs to clean it up explicitly so
    // the closure doesn't outlive the hint.
    stage.removeEventListener("pointerdown", dismissSwipeHint);
    if (swipeHint) swipeHint.classList.remove("show");
    try { localStorage.setItem(HINT_STORAGE_KEY, "1"); }
    catch (_) { /* private mode etc — best effort */ }
  };
  if (isMobile && swipeHint && !hintAlreadySeen()) {
    hintShowTimer = window.setTimeout(() => {
      hintShowTimer = null;
      swipeHint.classList.add("show");
      hintAutoDismissTimer = window.setTimeout(
        dismissSwipeHint,
        HINT_AUTO_DISMISS_MS,
      );
    }, HINT_DELAY_MS);
    stage.addEventListener("pointerdown", dismissSwipeHint, { once: true });
  }
  const angle = document.getElementById("angle");
  const angleReadout = document.getElementById("angle-readout");
  const tileBand = document.getElementById("tile-band");
  const tileBandReadout = document.getElementById("tile-band-readout");
  const starBand = document.getElementById("star-band");
  const starBandReadout = document.getElementById("star-band-readout");
  const zoomSlider = document.getElementById("zoom");
  const zoomReadout = document.getElementById("zoom-readout");
  const showStarsCb = document.getElementById("show-stars");
  const showTilesCb = document.getElementById("show-tiles");
  const starsGroup = document.getElementById("stars-group");
  const rosettesToggleRow = document.getElementById("rosettes-toggle-row");
  const showRosettesCb = document.getElementById("show-rosettes");
  const rosettesGroup = document.getElementById("rosettes-group");
  const rosetteS2 = document.getElementById("rosette-s2");
  const rosetteS3 = document.getElementById("rosette-s3");
  const rosetteH = document.getElementById("rosette-h");
  const rosetteHReadout = document.getElementById("rosette-h-readout");
  const rosettePhi = document.getElementById("rosette-phi");
  const rosettePhiReadout = document.getElementById("rosette-phi-readout");
  const rosetteIdealButtons = document.getElementById("rosette-ideal-buttons");
  const rosetteInfo = document.getElementById("rosette-info");
  const tilesGroup = document.getElementById("tiles-group");
  const tileWeaveCb = document.getElementById("tile-weave");
  const starWeaveCb = document.getElementById("star-weave");
  const harmonicSnapCb = document.getElementById("harmonic-snap");
  const svgBtn = document.getElementById("export-svg");
  const pngBtn = document.getElementById("export-png");
  const dxfBtn = document.getElementById("export-dxf");

  const tilePaletteContainer = document.getElementById("tile-palette");
  const starFillInput = document.getElementById("star-fill");
  const interstitialFillInput = document.getElementById("interstitial-fill");
  const starRibbonFillInput = document.getElementById("star-ribbon-fill");
  const starRibbonStrokeInput = document.getElementById("star-ribbon-stroke");
  const tileRibbonFillInput = document.getElementById("tile-ribbon-fill");
  const tileRibbonStrokeInput = document.getElementById("tile-ribbon-stroke");
  const backgroundInput = document.getElementById("background");
  const backgroundRow = document.getElementById("background-row");
  const paletteRandomizeBtn = document.getElementById("palette-randomize");

  // Apply the body background colour outside the canvas so the floating
  // panel sits on the same colour the canvas fills with.
  const applyBodyBackground = () => {
    document.body.style.background = state.background;
  };
  applyBodyBackground();

  // Hide group fieldsets entirely when their master toggle is off.
  // The Background swatch is only meaningful when nothing covers the
  // canvas — show it only when both stars and tiles are disabled, since
  // any other arrangement leaves the user-chosen layer colours dominant.
  const applyGroupVisibility = () => {
    starsGroup.hidden = !state.showStars;
    // Rosettes modify the star layer, so the whole section follows Stars
    // (the toggle row needs its own CSS rule: `.row { display: flex }`).
    rosettesToggleRow.hidden = !state.showStars;
    rosettesGroup.hidden = !(state.showStars && state.showRosettes);
    tilesGroup.hidden = !state.showTiles;
    backgroundRow.hidden = state.showStars || state.showTiles;
  };

  // Populate config dropdown.
  const configs = TilingSession.listConfigs();
  for (let i = 0; i < configs.length; i++) {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = configs[i];
    select.appendChild(opt);
  }
  select.value = String(state.configIdx);

  const session = new TilingSession(state.configIdx);

  // Bridge so the early `draw()` can re-project the world-space video
  // export selection rectangle whenever the canvas redraws (pan / zoom /
  // config switch). The video-region setup block below replaces this
  // no-op with a real function. Declaring it here keeps `draw()` happy
  // before that block has run.
  let drawVideoRegionOverlayIfVisible = () => {};

  // Resize canvas to viewport for crisp drawing on HiDPI.
  const sizeCanvas = () => {
    const dpr = canvasDpr();
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const pushViewport = () => {
    session.setViewport(window.innerWidth, window.innerHeight, state.panX, state.panY, state.zoom);
  };

  const draw = () => {
    pushViewport();
    session.render(ctx);
    // Keep the video-export selection overlay anchored to the tiling:
    // pan / zoom / config switches all redraw the canvas, and now also
    // re-project the world-space region into screen coords. The lookup
    // is by element id so we tolerate the function being called before
    // the video-region setup runs (early bootstrap paths).
    if (typeof drawVideoRegionOverlayIfVisible === "function") {
      drawVideoRegionOverlayIfVisible();
    }
  };

  const onResize = () => {
    sizeCanvas();
    draw();
  };
  window.addEventListener("resize", onResize);
  sizeCanvas();

  const updateZoomReadout = () => {
    zoomReadout.textContent = `${state.zoom.toFixed(2)}×`;
    zoomSlider.value = String(state.zoom);
  };

  const pushColors = () => {
    const sf = hexToRgb(state.starFill);
    const bg = hexToRgb(state.background);
    const inter = hexToRgb(state.interstitialFill);
    session.setStarFillColor(sf[0], sf[1], sf[2]);
    session.setInterstitialFillColor(inter[0], inter[1], inter[2]);
    const srf = hexToRgb(state.starRibbonFill);
    const srs = hexToRgb(state.starRibbonStroke);
    const trf = hexToRgb(state.tileRibbonFill);
    const trs = hexToRgb(state.tileRibbonStroke);
    session.setStarRibbonFillColor(srf[0], srf[1], srf[2]);
    session.setStarRibbonStrokeColor(srs[0], srs[1], srs[2]);
    session.setTileRibbonFillColor(trf[0], trf[1], trf[2]);
    session.setTileRibbonStrokeColor(trs[0], trs[1], trs[2]);
    session.setBackground(bg[0], bg[1], bg[2]);
    for (const [n, hex] of Object.entries(state.tilePalette)) {
      const [r, g, b] = hexToRgb(hex);
      session.setTilePaletteColor(parseInt(n, 10), r, g, b);
    }
  };

  // Build colour pickers for the polygon shapes present in the current
  // tiling. Called on init and on every config switch — the set of shapes
  // can change (e.g. switching from `6/m30/r(h1)` to `12-3/m30/r(c2)`
  // adds a 12-gon picker).
  // "Harmonic" star-contact angles for the current tiling: union of
  // `k * 180/n` (in degrees, strictly between 0 and 90) for every polygon
  // edge-count n in the tiling. These are the contact angles at which
  // Hankin star edges most cleanly align with the polygon's symmetry axes.
  // Examples:
  //   triangle (n=3): {60}
  //   square   (n=4): {45}
  //   hexagon  (n=6): {30, 60}
  //   octagon  (n=8): {22.5, 45, 67.5}
  //   dodecagon(n=12): {15, 30, 45, 60, 75}
  const rebuildHarmonics = () => {
    const counts = Array.from(session.tileShapeEdgeCounts());
    const set = new Set();
    for (const n of counts) {
      if (n < 3) continue;
      const step = 180 / n;
      for (let k = 1; k * step < 90 - 1e-9; k++) {
        // Round to avoid floating-point drift in the Set dedup.
        set.add(Math.round(k * step * 1000) / 1000);
      }
    }
    state.harmonics = Array.from(set).sort((a, b) => a - b);
  };

  // Snap `deg` to a harmonic (or half-harmonic) when harmonic snap is on.
  //
  // Two tiers:
  //   - True harmonics use the full ±SNAP_THRESHOLD_DEG window and always
  //     win when in range (a true harmonic is "more correct" than a midpoint).
  //   - Half-harmonics — midpoints between consecutive true harmonics, e.g.
  //     45° between hexagon's {30°, 60°} — use *half* the window so they're
  //     a gentler attractor and don't fight the user near a true harmonic.
  // If neither tier matches, `deg` is returned unchanged.
  const SNAP_THRESHOLD_DEG = 4;
  const snapAngle = (deg) => {
    if (!state.harmonicSnap || state.harmonics.length === 0) return deg;

    // Tier 1: true harmonics, full window.
    let best = deg;
    let bestD = SNAP_THRESHOLD_DEG;
    for (const h of state.harmonics) {
      const d = Math.abs(h - deg);
      if (d <= bestD) {
        bestD = d;
        best = h;
      }
    }
    if (best !== deg) return best;

    // Tier 2: half-harmonics, half window. Midpoints between consecutive
    // true harmonics, plus the midpoints between the slider edges (0°,
    // 90°) and the first/last harmonic. Hexagon {30°, 60°} therefore
    // gives halves at {15°, 45°, 75°}.
    const halfThreshold = SNAP_THRESHOLD_DEG / 2;
    let bestHalfD = halfThreshold;
    const considerHalf = (mid) => {
      const d = Math.abs(mid - deg);
      if (d <= bestHalfD) {
        bestHalfD = d;
        best = mid;
      }
    };
    const harmonics = state.harmonics;
    considerHalf((0 + harmonics[0]) / 2);
    for (let i = 0; i + 1 < harmonics.length; i++) {
      considerHalf((harmonics[i] + harmonics[i + 1]) / 2);
    }
    considerHalf((harmonics[harmonics.length - 1] + 90) / 2);
    return best;
  };

  const rebuildTilePalette = () => {
    tilePaletteContainer.innerHTML = "";
    const counts = Array.from(session.tileShapeEdgeCounts());
    counts.sort((a, b) => a - b);
    if (counts.length === 0) {
      tilePaletteContainer.innerHTML = '<span class="palette-title" style="color:#aaa">(none)</span>';
      return;
    }
    for (const n of counts) {
      const wrap = document.createElement("label");
      wrap.className = "swatch";
      const input = document.createElement("input");
      input.type = "color";
      const current = state.tilePalette[n] || FALLBACK_TILE_COLOR;
      input.value = current;
      // Persist any newly-added defaults so the next rebuild keeps them.
      state.tilePalette[n] = current;
      input.addEventListener("input", () => {
        state.tilePalette[n] = input.value;
        const [r, g, b] = hexToRgb(input.value);
        session.setTilePaletteColor(n, r, g, b);
        draw();
        scheduleHashUpdate();
      });
      const label = document.createElement("span");
      label.textContent = `${n}-gon`;
      wrap.appendChild(input);
      wrap.appendChild(label);
      tilePaletteContainer.appendChild(wrap);
    }
  };

  const formatAngle = (deg) =>
    Number.isInteger(deg) ? `${deg.toFixed(0)}°` : `${deg.toFixed(1)}°`;

  const POLYGON_NAMES = { 3: "triangle", 4: "square", 5: "pentagon", 6: "hexagon", 8: "octagon", 12: "dodecagon" };
  const polygonName = (n, plural) => {
    const base = POLYGON_NAMES[n] || `${n}-gon`;
    return plural ? `${base}s` : base;
  };

  // Rebuild the Lee-ideal buttons (one per eligible n at the current s) and
  // the fallback readout. Called after every star rebuild trigger: angle,
  // config, any rosette control, and once at init.
  // `prefetchedInfo`: the `rosetteInfo()` JSON that `session.applyState` already
  // returned (Rust makes that call itself), so init and `switchConfig` do not call it twice.
  const refreshRosetteUi = (prefetchedInfo = null) => {
    // The section is collapsed while Rosettes are off; the toggle handler
    // refreshes when it turns them on, so skip the per-drag DOM work here.
    if (!state.showRosettes) {
      rosetteInfo.textContent = "";
      return;
    }
    const flat = Array.from(session.rosetteIdealAngles());
    rosetteIdealButtons.replaceChildren();
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const n = flat[i];
      const deg = flat[i + 1];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.angle = String(deg);
      btn.textContent = `Lee ideal ${n}-gon (${formatAngle(deg)})`;
      rosetteIdealButtons.appendChild(btn);
    }
    let info;
    try {
      info = JSON.parse(prefetchedInfo ?? session.rosetteInfo());
    } catch (_) {
      rosetteInfo.textContent = "";
      return;
    }
    const ns = Object.keys(info.eligible).map(Number).sort((a, b) => a - b);
    const total = ns.reduce((acc, n) => acc + info.eligible[n], 0);
    if (total === 0) {
      rosetteInfo.textContent = `No tile in this tiling can hold a rosette at s = ${info.s}.`;
      return;
    }
    const fell = ns.filter((n) => info.fallback[n] > 0);
    if (fell.length === 0) {
      const built = ns.reduce((acc, n) => acc + info.built[n], 0);
      rosetteInfo.textContent = `All ${built} rosette tile${built === 1 ? "" : "s"} built.`;
      return;
    }
    const parts = fell.map((n) => {
      const fb = info.fallback[n];
      const el = info.eligible[n];
      return `${fb} of ${el} ${polygonName(n, el !== 1)} kept ${fb === 1 ? "its" : "their"} star`;
    });
    rosetteInfo.textContent = `${parts.join("; ")} (angle outside the rosette range).`;
  };

  // Sync DOM input values from `state`. Called once on init (after the hash
  // has been decoded) and on `switchConfig` (which resets pan/zoom). All
  // input elements with persisted state are updated; their own `input` /
  // `change` handlers do *not* fire because we set `.value` / `.checked`
  // programmatically.
  const applyStateToDom = () => {
    select.value = String(state.configIdx);
    angle.value = String(state.angleDeg);
    angleReadout.textContent = Number.isInteger(state.angleDeg)
      ? `${state.angleDeg.toFixed(0)}°`
      : `${state.angleDeg.toFixed(1)}°`;
    tileBand.value = String(state.tileBandWidth);
    tileBandReadout.textContent = `${state.tileBandWidth.toFixed(1)} px`;
    starBand.value = String(state.starBandWidth);
    starBandReadout.textContent = `${state.starBandWidth.toFixed(1)} px`;
    zoomSlider.value = String(state.zoom);
    showStarsCb.checked = state.showStars;
    showTilesCb.checked = state.showTiles;
    applyGroupVisibility();
    tileWeaveCb.checked = state.tileWeave;
    starWeaveCb.checked = state.starWeave;
    harmonicSnapCb.checked = state.harmonicSnap;
    showRosettesCb.checked = state.showRosettes;
    rosetteS2.checked = state.rosetteS === 2;
    rosetteS3.checked = state.rosetteS !== 2;
    rosetteH.value = String(state.rosetteH);
    rosetteHReadout.textContent = state.rosetteH.toFixed(2);
    rosettePhi.value = String(state.rosettePhiDeg);
    rosettePhiReadout.textContent = formatAngle(state.rosettePhiDeg);
    applyGroupVisibility();
    starFillInput.value = state.starFill;
    interstitialFillInput.value = state.interstitialFill;
    starRibbonFillInput.value = state.starRibbonFill;
    starRibbonStrokeInput.value = state.starRibbonStroke;
    tileRibbonFillInput.value = state.tileRibbonFill;
    tileRibbonStrokeInput.value = state.tileRibbonStroke;
    backgroundInput.value = state.background;
  };

  // Debounced URL-hash writer. Coalesces rapid changes (slider drag, wheel
  // zoom, pan) so the hash only gets stamped once interaction settles.
  // `history.replaceState` avoids polluting the back/forward stack and
  // doesn't fire `hashchange`.
  let hashTimer = null;
  const scheduleHashUpdate = () => {
    if (hashTimer !== null) clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      hashTimer = null;
      const enc = encodeState(state);
      try {
        history.replaceState(null, "", "#" + enc);
      } catch (_) {
        location.hash = enc;
      }
    }, 300);
  };

  // Initial state push.
  applyStateToDom();
  const initialRosetteInfo = session.applyState(JSON.stringify(state));
  rebuildTilePalette();
  rebuildHarmonics();
  updateZoomReadout();
  applyBodyBackground();
  refreshRosetteUi(initialRosetteInfo);
  draw();

  // --- Controls ----------------------------------------------------------

  const switchConfig = (idx) => {
    state.configIdx = idx;
    state.panX = 0;
    state.panY = 0;
    state.zoom = RESET_ZOOM;
    select.value = String(idx);
    session.setConfig(idx);
    const rosetteInfoJson = session.applyState(JSON.stringify(state));
    rebuildTilePalette();
    rebuildHarmonics();
    updateZoomReadout();
    refreshRosetteUi(rosetteInfoJson);
    draw();
    scheduleHashUpdate();
  };

  select.addEventListener("change", () => {
    switchConfig(parseInt(select.value, 10));
  });

  randomBtn.addEventListener("click", () => {
    if (configs.length <= 1) return;
    // 1) Pick a random *different* tiling. `switchConfig` also rebuilds
    //    `state.harmonics` for the new shape set, which we need below
    //    before picking an angle. Preserve the user's current zoom
    //    across the swap — `switchConfig` resets it to RESET_ZOOM, but
    //    the random button is meant to reroll the star layer, not the
    //    viewport.
    let idx = Math.floor(Math.random() * configs.length);
    if (idx === state.configIdx) {
      idx = (idx + 1) % configs.length;
    }
    const prevZoom = state.zoom;
    switchConfig(idx);
    state.zoom = prevZoom;
    zoomSlider.value = String(prevZoom);
    updateZoomReadout();

    // 2) Randomise whether the star ribbon (weave) is shown.
    starWeaveCb.checked = Math.random() < 0.5;
    starWeaveCb.dispatchEvent(new Event("change"));

    // 3) Randomise the star ribbon width across the full slider range
    //    [0, 40] with the slider's own 0.5 step.
    const w = Math.round(Math.random() * 80) / 2;
    starBand.value = String(w);
    starBand.dispatchEvent(new Event("input"));

    // 3b) The same two rolls for the tile layer: tile ribbon (weave) shown
    //     half the time, width uniform over [0, 40] at the 0.5 step.
    tileWeaveCb.checked = Math.random() < 0.5;
    tileWeaveCb.dispatchEvent(new Event("change"));
    const tw = Math.round(Math.random() * 80) / 2;
    tileBand.value = String(tw);
    tileBand.dispatchEvent(new Event("input"));

    // 4) Randomise the star contact angle. 50% of the time snap straight to
    //    a harmonic from the current tiling (the visually-pleasing
    //    integer-fraction angles); otherwise pick a uniform [0, 90] value
    //    at the slider's 0.5° step and let the existing input listener
    //    apply harmonic-snap if the user has it on.
    let deg;
    if (Math.random() < 0.5 && state.harmonics.length > 0) {
      deg = state.harmonics[Math.floor(Math.random() * state.harmonics.length)];
    } else {
      deg = Math.round(Math.random() * 180) / 2;
    }
    angle.value = String(deg);
    angle.dispatchEvent(new Event("input"));

    // 4b) Randomise the rosette. See `randomizeRosette`.
    randomizeRosette();

    // 5) Randomise the star colour palette (reuses the dice-button logic
    //    including the optional shuffle + edge-darken rolls).
    applyRandomPalette();
  });

  showStarsCb.addEventListener("change", () => {
    state.showStars = showStarsCb.checked;
    session.setShowStars(state.showStars);
    applyGroupVisibility();
    draw();
    scheduleHashUpdate();
  });

  showTilesCb.addEventListener("change", () => {
    state.showTiles = showTilesCb.checked;
    session.setShowTiles(state.showTiles);
    applyGroupVisibility();
    draw();
    scheduleHashUpdate();
  });

  tileWeaveCb.addEventListener("change", () => {
    state.tileWeave = tileWeaveCb.checked;
    session.setShowTileWeave(state.tileWeave);
    draw();
    scheduleHashUpdate();
  });

  starWeaveCb.addEventListener("change", () => {
    state.starWeave = starWeaveCb.checked;
    session.setShowStarWeave(state.starWeave);
    draw();
    scheduleHashUpdate();
  });

  // The single path for every star-angle change. Snaps to a harmonic only
  // when `snap` is true and harmonic snap is on. There is no rAF loop, so it
  // draws itself.
  const setAngleDeg = (deg, { snap = true } = {}) => {
    const v = snap ? snapAngle(deg) : deg;
    state.angleDeg = v;
    angle.value = String(v);
    angleReadout.textContent = formatAngle(v);
    session.setStarAngle((v * Math.PI) / 180);
    refreshRosetteUi();
    draw();
    scheduleHashUpdate();
  };

  // Live slider drag: track the raw value, no snapping. Same rationale as
  // the collapsed-mobile horizontal touch-drag — pulling the angle onto a
  // harmonic mid-drag makes the slider feel like it's stalling on snap
  // points and then jumping past them. The `change` handler below
  // applies snap once the user lets go.
  angle.addEventListener("input", () => {
    setAngleDeg(parseFloat(angle.value), { snap: false });
  });

  // `change` fires once interaction ends (mouseup / touchend / blur after
  // keyboard nudge) — apply the harmonic snap then so the final resting
  // angle settles on a harmonic when one is in range.
  angle.addEventListener("change", () => {
    setAngleDeg(state.angleDeg, { snap: true });
  });

  harmonicSnapCb.addEventListener("change", () => {
    state.harmonicSnap = harmonicSnapCb.checked;
    // Snap the current value immediately if turning the toggle on.
    if (state.harmonicSnap) {
      setAngleDeg(state.angleDeg, { snap: true });
    }
    scheduleHashUpdate();
  });

  // --- Rosettes ------------------------------------------------------------

  // Turning Rosettes ON jumps the star angle to Lee's ideal for the largest
  // eligible n at the current s (4.8.8 -> 67.5, 3.12.12 -> 75). Only this
  // user event does that: permalink restore, an s change and a tiling change
  // never move the angle. With no eligible tile the angle stays and the
  // readout says so.
  showRosettesCb.addEventListener("change", () => {
    state.showRosettes = showRosettesCb.checked;
    session.setRosette(state.showRosettes);
    if (state.showRosettes) {
      const flat = Array.from(session.rosetteIdealAngles());
      if (flat.length >= 2) {
        setAngleDeg(flat[flat.length - 1], { snap: true });
      }
    }
    applyGroupVisibility();
    refreshRosetteUi();
    draw();
    scheduleHashUpdate();
  });

  const onRosetteS = (s) => {
    state.rosetteS = s;
    session.setRosetteS(s);
    refreshRosetteUi();
    draw();
    scheduleHashUpdate();
  };
  rosetteS2.addEventListener("change", () => {
    if (rosetteS2.checked) onRosetteS(2);
  });
  rosetteS3.addEventListener("change", () => {
    if (rosetteS3.checked) onRosetteS(3);
  });

  rosetteH.addEventListener("input", () => {
    state.rosetteH = parseFloat(rosetteH.value);
    rosetteHReadout.textContent = state.rosetteH.toFixed(2);
    session.setRosetteH(state.rosetteH);
    refreshRosetteUi();
    draw();
    scheduleHashUpdate();
  });

  rosettePhi.addEventListener("input", () => {
    state.rosettePhiDeg = parseFloat(rosettePhi.value);
    rosettePhiReadout.textContent = formatAngle(state.rosettePhiDeg);
    session.setRosettePhi((state.rosettePhiDeg * Math.PI) / 180);
    refreshRosetteUi();
    draw();
    scheduleHashUpdate();
  });

  rosetteIdealButtons.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-angle]");
    if (!btn) return;
    setAngleDeg(parseFloat(btn.dataset.angle), { snap: true });
  });

  // Standard normal sample (Box-Muller).
  const gaussian = () => {
    const u = 1 - Math.random(); // (0, 1], keeps log finite
    const v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  // Gaussian around `mean` with spread `sigma`, truncated to the slider's
  // [min, max] by resampling and rounded to its step.
  const gaussianInSlider = (slider, mean, sigma) => {
    const min = parseFloat(slider.min);
    const max = parseFloat(slider.max);
    const step = parseFloat(slider.step);
    let x;
    for (let i = 0; i < 64; i++) {
      x = mean + sigma * gaussian();
      if (x >= min && x <= max) break;
    }
    x = Math.min(max, Math.max(min, x));
    const decimals = (slider.step.split(".")[1] || "").length;
    return parseFloat((Math.round(x / step) * step).toFixed(decimals));
  };

  // Dice-button rosette roll. Rosettes are on in ~40% of rolls. When on:
  // s = 2 with probability 2/3, s = 3 with 1/3. Then, if this tiling has any
  // Lee ideal at that s, half the time the star angle jumps to a random
  // ideal with h and φ reset to Lee's defaults (1, 0°). Otherwise the angle
  // from the main roll stays and h and φ are drawn from Gaussians centred on
  // those defaults, truncated to the slider ranges.
  // State is set directly, not via the checkbox's change event, because
  // that handler jumps the angle to the largest ideal.
  const ROSETTE_ON_P = 0.4;
  const ROSETTE_S2_P = 2 / 3;
  const ROSETTE_IDEAL_P = 0.5;
  const ROSETTE_H_SIGMA = 0.25;
  const ROSETTE_PHI_SIGMA_DEG = 12;
  const randomizeRosette = () => {
    state.showRosettes = Math.random() < ROSETTE_ON_P;
    showRosettesCb.checked = state.showRosettes;
    session.setRosette(state.showRosettes);
    if (state.showRosettes) {
      state.rosetteS = Math.random() < ROSETTE_S2_P ? 2 : 3;
      rosetteS2.checked = state.rosetteS === 2;
      rosetteS3.checked = state.rosetteS === 3;
      session.setRosetteS(state.rosetteS);

      const flat = Array.from(session.rosetteIdealAngles());
      const idealCount = Math.floor(flat.length / 2);
      const useIdeal = idealCount > 0 && Math.random() < ROSETTE_IDEAL_P;
      if (useIdeal) {
        state.rosetteH = 1;
        state.rosettePhiDeg = 0;
      } else {
        state.rosetteH = gaussianInSlider(rosetteH, 1, ROSETTE_H_SIGMA);
        state.rosettePhiDeg = gaussianInSlider(rosettePhi, 0, ROSETTE_PHI_SIGMA_DEG);
      }
      rosetteH.value = String(state.rosetteH);
      rosetteHReadout.textContent = state.rosetteH.toFixed(2);
      session.setRosetteH(state.rosetteH);
      rosettePhi.value = String(state.rosettePhiDeg);
      rosettePhiReadout.textContent = formatAngle(state.rosettePhiDeg);
      session.setRosettePhi((state.rosettePhiDeg * Math.PI) / 180);

      if (useIdeal) {
        // `setAngleDeg` refreshes the rosette UI, draws and updates the hash.
        applyGroupVisibility();
        const k = Math.floor(Math.random() * idealCount);
        setAngleDeg(flat[2 * k + 1], { snap: true });
        return;
      }
    }
    applyGroupVisibility();
    refreshRosetteUi();
    draw();
    scheduleHashUpdate();
  };

  const updateTileBandReadout = () => {
    tileBandReadout.textContent = `${state.tileBandWidth.toFixed(1)} px`;
  };
  const updateStarBandReadout = () => {
    starBandReadout.textContent = `${state.starBandWidth.toFixed(1)} px`;
  };
  updateTileBandReadout();
  updateStarBandReadout();
  tileBand.addEventListener("input", () => {
    state.tileBandWidth = parseFloat(tileBand.value);
    updateTileBandReadout();
    session.setTileBandWidth(state.tileBandWidth);
    draw();
    scheduleHashUpdate();
  });
  starBand.addEventListener("input", () => {
    state.starBandWidth = parseFloat(starBand.value);
    updateStarBandReadout();
    session.setStarBandWidth(state.starBandWidth);
    draw();
    scheduleHashUpdate();
  });

  zoomSlider.addEventListener("input", () => {
    const newZoom = parseFloat(zoomSlider.value);
    // Center-anchored: keep the screen-center world point fixed by scaling
    // pan by the same ratio as zoom. (Without this, zoom is anchored at the
    // world origin, which sits off-screen once the user has panned and the
    // content appears to fly out from a corner.)
    const ratio = newZoom / state.zoom;
    state.panX *= ratio;
    state.panY *= ratio;
    state.zoom = newZoom;
    updateZoomReadout();
    draw();
    scheduleHashUpdate();
  });

  // Colour pickers (non-palette ones).
  starFillInput.addEventListener("input", () => {
    state.starFill = starFillInput.value;
    const [r, g, b] = hexToRgb(state.starFill);
    session.setStarFillColor(r, g, b);
    draw();
    scheduleHashUpdate();
  });
  interstitialFillInput.addEventListener("input", () => {
    state.interstitialFill = interstitialFillInput.value;
    const [r, g, b] = hexToRgb(state.interstitialFill);
    session.setInterstitialFillColor(r, g, b);
    draw();
    scheduleHashUpdate();
  });
  starRibbonFillInput.addEventListener("input", () => {
    state.starRibbonFill = starRibbonFillInput.value;
    const [r, g, b] = hexToRgb(state.starRibbonFill);
    session.setStarRibbonFillColor(r, g, b);
    draw();
    scheduleHashUpdate();
  });
  starRibbonStrokeInput.addEventListener("input", () => {
    state.starRibbonStroke = starRibbonStrokeInput.value;
    const [r, g, b] = hexToRgb(state.starRibbonStroke);
    session.setStarRibbonStrokeColor(r, g, b);
    draw();
    scheduleHashUpdate();
  });
  tileRibbonFillInput.addEventListener("input", () => {
    state.tileRibbonFill = tileRibbonFillInput.value;
    const [r, g, b] = hexToRgb(state.tileRibbonFill);
    session.setTileRibbonFillColor(r, g, b);
    draw();
    scheduleHashUpdate();
  });
  tileRibbonStrokeInput.addEventListener("input", () => {
    state.tileRibbonStroke = tileRibbonStrokeInput.value;
    const [r, g, b] = hexToRgb(state.tileRibbonStroke);
    session.setTileRibbonStrokeColor(r, g, b);
    draw();
    scheduleHashUpdate();
  });
  backgroundInput.addEventListener("input", () => {
    state.background = backgroundInput.value;
    const [r, g, b] = hexToRgb(state.background);
    session.setBackground(r, g, b);
    applyBodyBackground();
    draw();
    scheduleHashUpdate();
  });

  // Curated palettes are baked into the wasm bundle (see
  // crates/gjh-wasm/data/palettes.json + build.rs), so picking one is a
  // synchronous call with no fetch, no parsing, no failure mode. The launch
  // randomiser fires immediately unless the user followed a permalink that
  // carried explicit star colours — those must not be clobbered.
  // Mined roll: a palette from the baked set plus random hue / saturation /
  // shuffle / darken tweaks (see `minedPaletteFromQuad`). It only sets the
  // four star-layer colours, so it first resets every other role to its
  // default (unless `keepNonStar`, used for the launch roll of a permalink
  // that carries its own tile and background colours).
  const applyMinedPalette = ({ keepNonStar }) => {
    if (!keepNonStar) {
      state.tilePalette = { ...DEFAULT_TILE_PALETTE };
      tileRibbonFillInput.value = DEFAULT_TILE_RIBBON_FILL;
      tileRibbonStrokeInput.value = DEFAULT_TILE_RIBBON_STROKE;
      backgroundInput.value = DEFAULT_BACKGROUND;
      tileRibbonFillInput.dispatchEvent(new Event("input"));
      tileRibbonStrokeInput.dispatchEvent(new Event("input"));
      backgroundInput.dispatchEvent(new Event("input"));
      pushColors();
      rebuildTilePalette();
    }
    const [sf, intf, rf, rs] = minedPaletteFromQuad(
      Array.from(TilingSession.randomPalette()),
      Math.random,
    );
    starFillInput.value = sf;
    interstitialFillInput.value = intf;
    starRibbonFillInput.value = rf;
    starRibbonStrokeInput.value = rs;
    // Re-use the existing input listeners to propagate state + push the
    // colours into the wasm session + redraw + sync the URL hash.
    starFillInput.dispatchEvent(new Event("input"));
    interstitialFillInput.dispatchEvent(new Event("input"));
    starRibbonFillInput.dispatchEvent(new Event("input"));
    starRibbonStrokeInput.dispatchEvent(new Event("input"));
  };

  // Generated roll: all twelve colours from the seeded generator, in the
  // order background, tile3/4/6/8/12, star fill, interstitial, star ribbon
  // fill, star ribbon stroke, tile ribbon fill, tile ribbon stroke. The
  // colours already satisfy the generator's contrast constraints, so no
  // hue shift / saturation / shuffle / darken steps are applied. With
  // `keepNonStar` only the four star-layer roles (indices 6-9) are applied.
  const applyGeneratedPalette = ({ keepNonStar }) => {
    const seed = Math.floor(Math.random() * 2 ** 32) >>> 0;
    const c = Array.from(TilingSession.generatePalette(seed));
    state.starFill = c[6];
    state.interstitialFill = c[7];
    state.starRibbonFill = c[8];
    state.starRibbonStroke = c[9];
    starFillInput.value = c[6];
    interstitialFillInput.value = c[7];
    starRibbonFillInput.value = c[8];
    starRibbonStrokeInput.value = c[9];
    if (!keepNonStar) {
      state.background = c[0];
      state.tilePalette = { 3: c[1], 4: c[2], 6: c[3], 8: c[4], 12: c[5] };
      state.tileRibbonFill = c[10];
      state.tileRibbonStroke = c[11];
      backgroundInput.value = c[0];
      tileRibbonFillInput.value = c[10];
      tileRibbonStrokeInput.value = c[11];
    }
    pushColors();
    rebuildTilePalette();
    applyBodyBackground();
    draw();
    scheduleHashUpdate();
  };

  // Dice: half of the rolls use the generator, half the mined set. The
  // options object is destructured so a click Event can never be read as one.
  const applyRandomPalette = ({ keepNonStar = false } = {}) => {
    if (Math.random() < GEN_SHARE) applyGeneratedPalette({ keepNonStar });
    else applyMinedPalette({ keepNonStar });
  };
  paletteRandomizeBtn.addEventListener("click", () => applyRandomPalette());
  paletteRandomizeBtn.disabled = false;
  // Launch behaviour:
  //   - No hash at all: roll a fully random tiling + star settings, exactly
  //     as if the user clicked the 🎲 button. This means every fresh visit
  //     lands on something different rather than the static defaults.
  //   - Hash but no star colours: keep the previous behaviour of rerolling
  //     just the palette so permalinked tilings/angles still load as shared.
  if (!hasHash) {
    randomBtn.click();
  } else if (!hashHadStarColors) {
    // Keep the permalink's tile and background colours; roll only the star layer.
    applyRandomPalette({ keepNonStar: true });
  }

  // Pointer-based pan + pinch zoom. Pointer Events unify mouse, pen, and
  // touch, so this single block handles desktop drag, iPhone single-finger
  // pan, and iPhone two-finger pinch-zoom. The canvas CSS sets
  // `touch-action: none` so the browser doesn't claim touch gestures first.
  const pointers = new Map(); // pointerId -> { x, y }
  let lastMidX = 0;
  let lastMidY = 0;
  let lastDist = 0;

  const pointerMidpoint = () => {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const p of pointers.values()) {
      sx += p.x;
      sy += p.y;
      n += 1;
    }
    return n > 0 ? { x: sx / n, y: sy / n } : { x: 0, y: 0 };
  };

  const pointerSpread = () => {
    if (pointers.size !== 2) return 0;
    const it = pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };

  const resampleGesture = () => {
    const m = pointerMidpoint();
    lastMidX = m.x;
    lastMidY = m.y;
    lastDist = pointerSpread();
  };

  canvas.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {}
    // Any change in the active pointer set resets the gesture baseline,
    // so adding/removing a finger doesn't cause a one-frame jump from the
    // mismatch between the old midpoint/distance and the new pointer set.
    resampleGesture();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const m = pointerMidpoint();
    const d = pointerSpread();

    if (pointers.size === 1) {
      const dx = m.x - lastMidX;
      const dy = m.y - lastMidY;
      // When the panel is collapsed AND the input is touch, repurpose the
      // single-finger drag: horizontal → star angle, vertical → star ribbon
      // width. Rationale: in collapsed-mobile mode the sliders are hidden
      // and there's no other way to live-tune those parameters, while
      // panning is less interesting when the user can't see what they're
      // moving away from. Two-finger pinch still zooms normally below.
      const mobileCollapsed =
        panel.classList.contains("collapsed") && e.pointerType === "touch";
      if (mobileCollapsed) {
        // ~360px of horizontal travel = full 0–90° sweep (one phone-width-ish).
        // Important: do NOT run snapAngle here. Each pointermove's dx is
        // tiny (typically 0.25–0.75°), but harmonic-snap pulls anything
        // within 4° of a harmonic back onto it, so accumulating small
        // touch deltas would get stuck on a harmonic until a single frame
        // happens to push past the 4° threshold — the user sees the angle
        // stall and then jump. The slider still snaps when grabbed.
        if (dx !== 0) {
          const next = Math.max(0, Math.min(90, state.angleDeg + dx * (90 / 360) * 1.25));
          setAngleDeg(next, { snap: false });
        }
        // Drag up = thicker ribbon (matches the up-arrow-as-"more" idiom).
        // ~180px of vertical travel = full 0–40px sweep (2× the original
        // 360px sensitivity — the slower rate felt unresponsive on phones).
        if (dy !== 0) {
          const w = Math.max(0, Math.min(40, state.starBandWidth - dy * (40 / 360) * 2.0));
          state.starBandWidth = Math.round(w * 2) / 2;
          starBand.value = String(state.starBandWidth);
          starBandReadout.textContent = `${state.starBandWidth.toFixed(1)} px`;
          session.setStarBandWidth(state.starBandWidth);
        }
      } else {
        state.panX += dx;
        state.panY += dy;
      }
    } else if (pointers.size === 2 && lastDist > 0 && d > 0) {
      // Two-finger pinch → zoom anchored at the gesture midpoint, plus
      // pan with the midpoint motion so the pinch also drags content.
      const factor = d / lastDist;
      const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom * factor));
      const cx = m.x - window.innerWidth / 2;
      const cy = m.y - window.innerHeight / 2;
      const wx = (cx - state.panX) / state.zoom;
      const wy = (cy - state.panY) / state.zoom;
      state.zoom = newZoom;
      state.panX = cx - wx * state.zoom;
      state.panY = cy - wy * state.zoom;
      state.panX += m.x - lastMidX;
      state.panY += m.y - lastMidY;
      updateZoomReadout();
    }

    lastMidX = m.x;
    lastMidY = m.y;
    lastDist = d;
    draw();
    scheduleHashUpdate();
  });

  const releasePointer = (e) => {
    const wasTouch = e.pointerType === "touch";
    const wasCollapsed = panel.classList.contains("collapsed");
    if (pointers.has(e.pointerId)) {
      pointers.delete(e.pointerId);
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
    }
    // Once all fingers are up after a collapsed-mobile single-finger drag,
    // apply harmonic-snap to the star angle. Snapping is suppressed during
    // the live drag (see the pointermove notes) to keep motion smooth, but
    // the *final* angle should still settle onto a harmonic when snap is on.
    if (wasTouch && wasCollapsed && pointers.size === 0) {
      setAngleDeg(state.angleDeg, { snap: true });
    }
    resampleGesture();
  };
  canvas.addEventListener("pointerup", releasePointer);
  canvas.addEventListener("pointercancel", releasePointer);

  // Wheel to zoom — centre-anchored, matching the slider. (Cursor-anchored
  // zoom is too aggressive when the cursor is near a corner: the content
  // appears to fly out of that corner. Keeping the screen-centre world
  // point fixed reads more naturally.)
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.001);
      const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom * factor));
      const ratio = newZoom / state.zoom;
      state.panX *= ratio;
      state.panY *= ratio;
      state.zoom = newZoom;
      updateZoomReadout();
      draw();
      scheduleHashUpdate();
    },
    { passive: false }
  );

  // Prevent iOS Safari's legacy gesture events from firing alongside
  // Pointer Events (some Safari versions still emit these even with
  // `touch-action: none`). Without these, the OS may intercept a
  // two-finger pinch as a page-level zoom.
  canvas.addEventListener("gesturestart", (e) => e.preventDefault());
  canvas.addEventListener("gesturechange", (e) => e.preventDefault());
  canvas.addEventListener("gestureend", (e) => e.preventDefault());

  // Export buttons.
  svgBtn.addEventListener("click", () => {
    pushViewport();
    const svg = session.exportSvg();
    download(svg, `tiling-${configs[state.configIdx].replace(/\//g, "_")}.svg`, "image/svg+xml");
  });

  pngBtn.addEventListener("click", () => {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      triggerDownload(url, `tiling-${configs[state.configIdx].replace(/\//g, "_")}.png`);
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }, "image/png");
  });

  dxfBtn.addEventListener("click", () => {
    pushViewport();
    const dxf = session.exportDxf();
    download(dxf, `tiling-${configs[state.configIdx].replace(/\//g, "_")}.dxf`, "application/dxf");
  });

  // --- Video export ------------------------------------------------------
  //
  // Renders an angle sweep, either into a video file via
  // `canvas.captureStream(fps)` + `MediaRecorder`, or (Output = PNG
  // sequence) into a zip of lossless PNG frames, one per frame, for when the
  // browser's video encoder blurs the detail. Uses the current canvas size,
  // viewport, and styling settings; only `star_angle` changes during the
  // sweep. Original angle is restored on completion.

  const videoStartAngle = document.getElementById("video-start-angle");
  const videoEndAngle = document.getElementById("video-end-angle");
  const videoStartReadout = document.getElementById("video-start-readout");
  const videoEndReadout = document.getElementById("video-end-readout");
  const videoReverses = document.getElementById("video-reverses");
  const videoDuration = document.getElementById("video-duration");
  const videoDurationReadout = document.getElementById("video-duration-readout");
  const videoFps = document.getElementById("video-fps");
  const videoFpsReadout = document.getElementById("video-fps-readout");
  const videoFormat = document.getElementById("video-format");
  const videoFormatRow = document.getElementById("video-format-row");
  const videoOutput = document.getElementById("video-output");
  const videoBtn = document.getElementById("export-video");
  const videoStatus = document.getElementById("video-status");
  const videoExportSection = document.getElementById("video-export-section");

  // --- Video export region (rectangle selection overlay) -----------------
  //
  // Stored in WORLD coordinates (the same space the tiling cell polygons
  // live in — pre-view-transform). That way the rectangle is locked to the
  // tiling content: pan / zoom / window resize all move the on-screen
  // representation together with the tiles, never independently of them.
  // The on-screen rect is just `worldToScreen` applied to the four corners.
  // Lazy-initialised on first draw so we can size it to the current
  // viewport (75% × 75% of the visible area, centered on the view).
  let videoRegion = null;
  const DEFAULT_REGION_FRAC = 0.75;
  // Minimum on-screen size, in CSS pixels. Converted to world units per
  // drag via `MIN_REGION_SCREEN_PX / zoom` so the rect can shrink with
  // zoom-out but never collapse to an unusable splinter.
  const MIN_REGION_SCREEN_PX = 50;
  const HANDLE_SIZE = 14;

  // World ↔ screen helpers. Matches the `view_transform` in gjh-wasm:
  //   screen = world * zoom + (W/2 + pan, H/2 + pan)
  // Read `state` at call time so the helpers stay correct across
  // pan / zoom changes without needing to be regenerated.
  const worldToScreen = (wx, wy) => ({
    sx: wx * state.zoom + window.innerWidth / 2 + state.panX,
    sy: wy * state.zoom + window.innerHeight / 2 + state.panY,
  });
  const screenToWorld = (sx, sy) => ({
    wx: (sx - window.innerWidth / 2 - state.panX) / state.zoom,
    wy: (sy - window.innerHeight / 2 - state.panY) / state.zoom,
  });

  const initVideoRegionIfNeeded = () => {
    if (videoRegion) return;
    // Centre of the current view, in world coords. With pan=0 this is
    // world origin; non-zero pan shifts the view, so the rect should
    // follow the view's centre point rather than world origin.
    const cwx = -state.panX / state.zoom;
    const cwy = -state.panY / state.zoom;
    const ww = (DEFAULT_REGION_FRAC * window.innerWidth) / state.zoom;
    const wh = (DEFAULT_REGION_FRAC * window.innerHeight) / state.zoom;
    videoRegion = { x: cwx - ww / 2, y: cwy - wh / 2, w: ww, h: wh };
  };

  const videoRegionOverlay = document.getElementById("video-region-overlay");
  const videoRegionMask = document.getElementById("video-region-mask");
  const videoRegionRect = document.getElementById("video-region-rect");
  const videoRegionHandles = Object.fromEntries(
    Array.from(videoRegionOverlay.querySelectorAll(".vr-handle"))
      .map((el) => [el.dataset.vrHandle, el]),
  );

  // Position the overlay's mask + rect + handles for the current viewport
  // size and `videoRegion`. Cheap to call on every pointer move / resize
  // / pan / zoom — the overlay redraws cheaply since SVG attribute updates
  // are batched by the browser.
  const drawVideoRegionOverlay = () => {
    initVideoRegionIfNeeded();
    const W = window.innerWidth;
    const H = window.innerHeight;
    videoRegionOverlay.setAttribute("width", W);
    videoRegionOverlay.setAttribute("height", H);

    // Convert the stored world rect to on-screen coordinates via the
    // current view transform. As pan/zoom change the same world rect
    // appears in different screen positions, matching the tiling.
    const tl = worldToScreen(videoRegion.x, videoRegion.y);
    const br = worldToScreen(videoRegion.x + videoRegion.w, videoRegion.y + videoRegion.h);
    const x = tl.sx;
    const y = tl.sy;
    const w = br.sx - tl.sx;
    const h = br.sy - tl.sy;

    // Even-odd fill: outer rect (full viewport) minus inner rect (the
    // selection) gives a darkened frame around the selection in one path.
    videoRegionMask.setAttribute(
      "d",
      `M0 0 H${W} V${H} H0 Z M${x} ${y} H${x + w} V${y + h} H${x} Z`,
    );

    videoRegionRect.setAttribute("x", x);
    videoRegionRect.setAttribute("y", y);
    videoRegionRect.setAttribute("width", w);
    videoRegionRect.setAttribute("height", h);

    const HS = HANDLE_SIZE;
    const place = (name, cx, cy) => {
      const el = videoRegionHandles[name];
      el.setAttribute("x", cx - HS / 2);
      el.setAttribute("y", cy - HS / 2);
    };
    place("nw", x, y);
    place("n", x + w / 2, y);
    place("ne", x + w, y);
    place("e", x + w, y + h / 2);
    place("se", x + w, y + h);
    place("s", x + w / 2, y + h);
    place("sw", x, y + h);
    place("w", x, y + h / 2);
  };

  // Visibility is tied to the <details> being open *and* the panel being
  // expanded — collapsing the panel hides the controls, so the overlay
  // shouldn't linger. The `toggle` event fires when <details> opens or
  // closes; the panel-toggle button click handler will also re-evaluate.
  const updateVideoRegionVisibility = () => {
    const visible = videoExportSection.open && !panel.classList.contains("collapsed");
    // Use a CSS class instead of the `hidden` attribute: `HTMLElement.hidden`
    // is defined on HTMLElement and doesn't reflect to attributes on
    // SVGElement, so `videoRegionOverlay.hidden = …` silently no-ops on
    // SVG and the overlay never appears. classList works on both.
    videoRegionOverlay.classList.toggle("visible", visible);
    // Also mark the panel so CSS can hide the Stars + Tiles control groups
    // — they take up most of the panel height and aren't relevant while
    // configuring a video export.
    panel.classList.toggle("video-active", videoExportSection.open);
    if (visible) drawVideoRegionOverlay();
  };
  videoExportSection.addEventListener("toggle", updateVideoRegionVisibility);
  // Re-evaluate when the panel collapses / expands. The existing
  // panel-toggle click handler (above) doesn't dispatch an event, so we
  // observe class changes on the panel directly.
  const panelObserver = new MutationObserver(updateVideoRegionVisibility);
  panelObserver.observe(panel, { attributes: true, attributeFilter: ["class"] });
  // Keep the overlay correctly sized on viewport changes. (The world rect
  // itself doesn't change; only its on-screen projection does.)
  window.addEventListener("resize", () => {
    if (videoRegionOverlay.classList.contains("visible")) drawVideoRegionOverlay();
  });
  // Install the bridge `draw()` uses to re-project the world rect after
  // every render. The early no-op stub is replaced now that
  // `drawVideoRegionOverlay` exists.
  drawVideoRegionOverlayIfVisible = () => {
    if (videoRegionOverlay.classList.contains("visible")) drawVideoRegionOverlay();
  };

  // Drag interaction. `handleKind` is one of:
  //   "move" → drag the whole rect
  //   "nw"|"n"|"ne"|"e"|"se"|"s"|"sw"|"w" → resize from that corner/edge
  // We capture the pointer to the SVG element so events keep firing
  // even when the cursor strays outside the original target while
  // dragging (e.g. a corner pulled past a viewport edge).
  let videoRegionDrag = null;

  // Pixel-radius within which a dragged corner snaps onto the nearest star
  // center. Sized so the snap feels intentional (kicks in close to the
  // vertex) without being sticky when the user wants a free position.
  const CORNER_SNAP_PX = 14;
  const isCornerKind = (k) => k === "nw" || k === "ne" || k === "se" || k === "sw";

  const startVideoRegionDrag = (e, handleKind) => {
    if (!videoExportSection.open) return;
    e.stopPropagation();
    e.preventDefault();
    initVideoRegionIfNeeded();
    // Cache star centers once at drag start, converted to WORLD coords so
    // the snap test is invariant to any pan/zoom that might happen mid-drag.
    // Only corner handles snap; edge and "move" drags skip the WASM
    // round-trip entirely.
    let starCentersWorld = null;
    if (isCornerKind(handleKind) && typeof session.starCenters === "function") {
      try {
        const arr = session.starCenters();
        starCentersWorld = new Array(arr.length);
        for (let i = 0; i < arr.length; i += 2) {
          const w = screenToWorld(arr[i], arr[i + 1]);
          starCentersWorld[i] = w.wx;
          starCentersWorld[i + 1] = w.wy;
        }
      } catch (_) { starCentersWorld = null; }
    }
    videoRegionDrag = {
      pointerId: e.pointerId,
      kind: handleKind,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRegion: { ...videoRegion },
      starCentersWorld,
    };
    try {
      videoRegionOverlay.setPointerCapture(e.pointerId);
    } catch (_) { /* some browsers reject capture on synthetic events */ }
  };

  videoRegionRect.addEventListener("pointerdown", (e) => startVideoRegionDrag(e, "move"));
  for (const [name, el] of Object.entries(videoRegionHandles)) {
    el.addEventListener("pointerdown", (e) => startVideoRegionDrag(e, name));
  }

  videoRegionOverlay.addEventListener("pointermove", (e) => {
    if (!videoRegionDrag || e.pointerId !== videoRegionDrag.pointerId) return;
    const z = state.zoom;
    // Pointer deltas convert to world units by dividing by zoom — the
    // rect now lives in world space, so a 100px screen drag at 2× zoom
    // is only 50 world units.
    const dxW = (e.clientX - videoRegionDrag.startClientX) / z;
    const dyW = (e.clientY - videoRegionDrag.startClientY) / z;
    const r = { ...videoRegionDrag.startRegion };
    const kind = videoRegionDrag.kind;
    // Minimum size expressed in world units so the rect can't collapse
    // visually below `MIN_REGION_SCREEN_PX` at the current zoom.
    const minW = MIN_REGION_SCREEN_PX / z;

    if (kind === "move") {
      // Free translation — no clamping to the viewport since the rect
      // lives in world space and may legitimately sit outside the current
      // view (the user can pan the tiling to bring it back).
      videoRegion.x = r.x + dxW;
      videoRegion.y = r.y + dyW;
      videoRegion.w = r.w;
      videoRegion.h = r.h;
    } else {
      // Resize from the named corner / edge. Compute new (x1,y1) and
      // (x2,y2) so each edge moves independently and a single dx
      // applied to both w+e sides would translate rather than resize.
      let x1 = r.x, x2 = r.x + r.w;
      let y1 = r.y, y2 = r.y + r.h;
      if (kind.includes("w")) x1 = Math.min(x2 - minW, x1 + dxW);
      if (kind.includes("e")) x2 = Math.max(x1 + minW, x2 + dxW);
      if (kind.includes("n")) y1 = Math.min(y2 - minW, y1 + dyW);
      if (kind.includes("s")) y2 = Math.max(y1 + minW, y2 + dyW);

      // Corner-snap: pull the dragged corner onto the nearest star center
      // within `CORNER_SNAP_PX` of screen distance. Snap targets are
      // stored in world coords so they don't drift if pan/zoom changes
      // during the drag. Threshold is `CORNER_SNAP_PX / zoom` in world
      // units so the visual snap radius stays constant on screen.
      if (isCornerKind(kind) && videoRegionDrag.starCentersWorld && videoRegionDrag.starCentersWorld.length >= 2) {
        const cornerWx = kind.includes("w") ? x1 : x2;
        const cornerWy = kind.includes("n") ? y1 : y2;
        const threshW = CORNER_SNAP_PX / z;
        let bestD2 = threshW * threshW;
        let snapWx = null, snapWy = null;
        const cs = videoRegionDrag.starCentersWorld;
        for (let i = 0; i < cs.length; i += 2) {
          const ddx = cs[i] - cornerWx;
          const ddy = cs[i + 1] - cornerWy;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < bestD2) { bestD2 = d2; snapWx = cs[i]; snapWy = cs[i + 1]; }
        }
        if (snapWx !== null) {
          if (kind.includes("w")) x1 = Math.min(x2 - minW, snapWx);
          if (kind.includes("e")) x2 = Math.max(x1 + minW, snapWx);
          if (kind.includes("n")) y1 = Math.min(y2 - minW, snapWy);
          if (kind.includes("s")) y2 = Math.max(y1 + minW, snapWy);
        }
      }

      videoRegion.x = x1;
      videoRegion.w = x2 - x1;
      videoRegion.y = y1;
      videoRegion.h = y2 - y1;
    }

    drawVideoRegionOverlay();
  });

  const endVideoRegionDrag = (e) => {
    if (!videoRegionDrag || e.pointerId !== videoRegionDrag.pointerId) return;
    try {
      videoRegionOverlay.releasePointerCapture(e.pointerId);
    } catch (_) {}
    videoRegionDrag = null;
  };
  videoRegionOverlay.addEventListener("pointerup", endVideoRegionDrag);
  videoRegionOverlay.addEventListener("pointercancel", endVideoRegionDrag);

  // Ordered preference list: prefer modern codecs and MP4 containers (better
  // for editor / NLE compatibility), fall back to WebM where MP4 isn't
  // supported by the browser's MediaRecorder. HEVC/H.265 is mostly Safari-
  // only; H.264 lands in newer Chrome/Edge; VP9/VP8 lands everywhere else.
  // AVI is intentionally absent — no mainstream browser MediaRecorder
  // produces it without bundling a JS encoder (e.g. ffmpeg.wasm).
  const VIDEO_FORMATS = [
    { label: "MP4 (HEVC / H.265)", mime: "video/mp4;codecs=hvc1", ext: "mp4" },
    { label: "MP4 (H.264)", mime: "video/mp4;codecs=avc1", ext: "mp4" },
    { label: "WebM (VP9)", mime: "video/webm;codecs=vp9", ext: "webm" },
    { label: "WebM (VP8)", mime: "video/webm;codecs=vp8", ext: "webm" },
    { label: "WebM (default)", mime: "video/webm", ext: "webm" },
  ];
  const supportedFormats = typeof MediaRecorder !== "undefined"
    ? VIDEO_FORMATS.filter((f) => MediaRecorder.isTypeSupported(f.mime))
    : [];
  if (supportedFormats.length === 0) {
    const opt = document.createElement("option");
    opt.textContent = "(no supported codecs)";
    opt.disabled = true;
    videoFormat.appendChild(opt);
  } else {
    for (const f of supportedFormats) {
      const opt = document.createElement("option");
      opt.value = f.mime;
      opt.dataset.ext = f.ext;
      opt.textContent = f.label;
      videoFormat.appendChild(opt);
    }
  }

  let videoRecording = false;
  // Output selector: Video (default) or PNG sequence. The codec row only
  // applies to video. PNG export needs no MediaRecorder, so it stays
  // available in browsers that can't record video.
  const pngOutput = () => videoOutput.value === "png-zip";
  // `resetStatus` is set when the selection changes (and at start-up); after
  // an export the "Saved ..." message stays.
  const updateVideoOutputUi = (resetStatus = false) => {
    const png = pngOutput();
    const cannotRecord = !png && supportedFormats.length === 0;
    videoFormatRow.hidden = png;
    videoBtn.textContent = png ? "Export PNGs" : "Record";
    if (videoRecording) return;
    videoBtn.disabled = cannotRecord;
    if (resetStatus) {
      videoStatus.textContent = cannotRecord
        ? "This browser can't record video. Choose PNG sequence instead."
        : "";
    }
  };
  videoOutput.addEventListener("change", () => updateVideoOutputUi(true));
  updateVideoOutputUi(true);

  const updateVideoStartReadout = () => {
    const v = parseFloat(videoStartAngle.value);
    videoStartReadout.textContent = Number.isInteger(v) ? `${v.toFixed(0)}°` : `${v.toFixed(1)}°`;
  };
  const updateVideoEndReadout = () => {
    const v = parseFloat(videoEndAngle.value);
    videoEndReadout.textContent = Number.isInteger(v) ? `${v.toFixed(0)}°` : `${v.toFixed(1)}°`;
  };
  const updateVideoDurationReadout = () => {
    videoDurationReadout.textContent = `${parseFloat(videoDuration.value).toFixed(1)} s`;
  };
  const updateVideoFpsReadout = () => {
    videoFpsReadout.textContent = String(parseInt(videoFps.value, 10));
  };
  updateVideoStartReadout();
  updateVideoEndReadout();
  updateVideoDurationReadout();
  updateVideoFpsReadout();
  videoStartAngle.addEventListener("input", updateVideoStartReadout);
  videoEndAngle.addEventListener("input", updateVideoEndReadout);
  // Harmonic snap on release — mirrors the main star-angle slider: raw
  // tracking during the drag, snap to a harmonic (or half-harmonic) once
  // the user lets go. `snapAngle` honours the same harmonic-snap toggle
  // the star slider uses, so disabling snap globally also disables it
  // for the video range inputs.
  const snapVideoAngle = (input, updateReadout) => {
    const raw = parseFloat(input.value);
    const snapped = snapAngle(raw);
    if (snapped !== raw) {
      input.value = String(snapped);
      updateReadout();
    }
  };
  videoStartAngle.addEventListener("change", () =>
    snapVideoAngle(videoStartAngle, updateVideoStartReadout),
  );
  videoEndAngle.addEventListener("change", () =>
    snapVideoAngle(videoEndAngle, updateVideoEndReadout),
  );
  videoDuration.addEventListener("input", updateVideoDurationReadout);
  videoFps.addEventListener("input", updateVideoFpsReadout);

  videoBtn.addEventListener("click", async () => {
    if (videoRecording) return;
    const png = pngOutput();
    if (!png && supportedFormats.length === 0) return;
    videoRecording = true;
    videoBtn.disabled = true;
    videoOutput.disabled = true;

    const startDeg = parseFloat(videoStartAngle.value);
    const endDeg = parseFloat(videoEndAngle.value);
    // Number of times the animation reverses direction. 0 = play linearly
    // from start → end. n ≥ 1 = ping-pong with n reverse legs, producing
    // 2n segments alternating forward / reverse (so n=1 → start→end→start,
    // n=2 → start→end→start→end→start, etc.).
    const reverseCount = Math.max(0, Math.floor(parseFloat(videoReverses.value) || 0));
    const segments = reverseCount === 0 ? 1 : 2 * reverseCount;
    const durationSec = parseFloat(videoDuration.value);
    const fps = parseInt(videoFps.value, 10);
    const totalFrames = Math.max(2, Math.round(durationSec * fps));
    const frameIntervalMs = 1000 / fps;
    const savedAngleRad = (state.angleDeg * Math.PI) / 180;

    const baseName = `tiling-${configs[state.configIdx].replace(/\//g, "_")}`;
    const finish = () => {
      videoRecording = false;
      videoOutput.disabled = false;
      updateVideoOutputUi();
    };

    // Star angle (degrees) of frame `i` of the sweep.
    const sweepAngleDeg = (i) => {
      const t = i / (totalFrames - 1);
      if (segments === 1) return startDeg + (endDeg - startDeg) * t;
      // Split [0,1] into `segments` equal pieces. Even-indexed pieces
      // play forward (start → end), odd-indexed pieces play in reverse
      // (end → start). For n ≥ 1 the final segment is a reverse, so
      // the file ends back at the start angle and loops cleanly.
      const scaled = t * segments;
      let seg = Math.floor(scaled);
      if (seg >= segments) seg = segments - 1;
      const local = scaled - seg;
      const u = (seg % 2 === 0) ? local : (1 - local);
      return startDeg + (endDeg - startDeg) * u;
    };

    // Crop region in canvas-buffer pixels. The rect is stored in world
    // coords; map it through the current view transform → screen (CSS)
    // pixels → multiply by `dpr` to land in canvas buffer pixels. Clamp
    // to the canvas bounds so a partially off-screen rect still captures
    // the visible portion. We force even output dimensions because some
    // H.264 / HEVC encoders refuse odd widths/heights ("YUV 4:2:0
    // requires even dimensions").
    const evenify = (n) => Math.max(2, n - (n % 2));
    initVideoRegionIfNeeded();
    const dpr = canvasDpr();
    const tlScr = worldToScreen(videoRegion.x, videoRegion.y);
    const brScr = worldToScreen(videoRegion.x + videoRegion.w, videoRegion.y + videoRegion.h);
    const sx0 = Math.max(0, Math.round(tlScr.sx * dpr));
    const sy0 = Math.max(0, Math.round(tlScr.sy * dpr));
    const sx1 = Math.min(canvas.width, Math.round(brScr.sx * dpr));
    const sy1 = Math.min(canvas.height, Math.round(brScr.sy * dpr));
    const srcX = sx0;
    const srcY = sy0;
    const srcW = evenify(Math.max(2, sx1 - sx0));
    const srcH = evenify(Math.max(2, sy1 - sy0));

    // Offscreen canvas at the crop size — we render the main scene to
    // the visible canvas as usual, then `drawImage` the cropped region
    // into this offscreen canvas and capture *that* stream. The
    // resulting video file therefore contains only the selected region
    // at its natural pixel size (no scaling, no letterboxing).
    const videoCanvas = document.createElement("canvas");
    videoCanvas.width = srcW;
    videoCanvas.height = srcH;
    const videoCtx = videoCanvas.getContext("2d");

    // Renders frame `i` and copies the crop region into `videoCanvas`.
    // The source canvas changes every frame (new star angle), so the blit
    // runs every frame.
    const renderFrame = (i) => {
      session.setStarAngle((sweepAngleDeg(i) * Math.PI) / 180);
      pushViewport();
      session.render(ctx);
      videoCtx.drawImage(canvas, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
    };

    if (png) {
      // PNG sequence: every frame is encoded losslessly with
      // `toBlob("image/png")` and stored in a zip (no recompression; PNG is
      // already deflated). No wall-clock pacing: frames are numbered, and
      // `sequence.json` records the fps for reassembly. Frame payloads stay
      // Blobs; only their bytes' CRC-32 is computed in JS.
      const zip = new ZipWriter();
      const pad = Math.max(4, String(totalFrames).length);
      const angles = [];
      let failure = null;
      try {
        for (let i = 0; i < totalFrames; i++) {
          renderFrame(i);
          angles.push(sweepAngleDeg(i));
          const blob = await new Promise((r) => videoCanvas.toBlob(r, "image/png"));
          if (!blob) throw new Error("the browser could not encode a PNG frame");
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const frameName = `frame_${String(i + 1).padStart(pad, "0")}.png`;
          zip.addEntry(`${baseName}/${frameName}`, blob, crc32(bytes), bytes.length);
          videoStatus.textContent = `Rendering PNG ${i + 1} / ${totalFrames}`;
        }
        const meta = {
          config: configs[state.configIdx],
          configIdx: state.configIdx,
          frames: totalFrames,
          fps,
          width: srcW,
          height: srcH,
          startDeg,
          endDeg,
          reverses: reverseCount,
          frameNames: `frame_%0${pad}d.png`,
          angleDeg: angles,
          ffmpeg: `ffmpeg -framerate ${fps} -i frame_%0${pad}d.png -c:v libx264 -crf 12 -pix_fmt yuv420p out.mp4`,
        };
        zip.add(`${baseName}/sequence.json`, new TextEncoder().encode(JSON.stringify(meta, null, 2) + "\n"));
      } catch (err) {
        failure = err;
      } finally {
        session.setStarAngle(savedAngleRad);
        draw();
      }
      if (failure) {
        videoStatus.textContent = failure instanceof ZipLimitError
          ? `Too large for a zip (${failure.message}). Shorten the duration, lower the FPS or shrink the region.`
          : `PNG export failed: ${failure.message}`;
      } else {
        const blob = new Blob(zip.finish(), { type: "application/zip" });
        const url = URL.createObjectURL(blob);
        const name = `${baseName}-png.zip`;
        triggerDownload(url, name);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        videoStatus.textContent =
          `Saved ${name} (${totalFrames} frames, ${(blob.size / 1024 / 1024).toFixed(1)} MB)`;
      }
      finish();
      return;
    }

    const fmtOpt = videoFormat.selectedOptions[0];
    const mime = fmtOpt.value;
    const ext = fmtOpt.dataset.ext;

    // Auto-sample capture at the requested FPS. We *originally* used
    // `captureStream(0)` + manual `track.requestFrame()` so the recorded
    // video would be frame-locked to our render loop, but `requestFrame`
    // is unevenly supported (Safari historically silently no-ops it). In
    // that case only the implicit first frame is captured and the file
    // looks like a single static image. `captureStream(fps)` is portable:
    // the browser samples the canvas at `fps` Hz, and our render loop
    // simply keeps the canvas up to date at that rate.
    const stream = videoCanvas.captureStream(fps);
    const track = stream.getVideoTracks()[0];

    let recorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 8_000_000,
      });
    } catch (err) {
      videoStatus.textContent = `Recorder failed: ${err.message}`;
      finish();
      return;
    }

    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });

    recorder.start();

    try {
      // Pace frame submission against wall-clock time so the resulting
      // file's playback duration matches the requested duration. We don't
      // rely on requestAnimationFrame because the browser may throttle it
      // (background tabs) or run faster than the target FPS.
      const t0 = performance.now();
      for (let i = 0; i < totalFrames; i++) {
        // The captureStream track samples `videoCanvas` at `fps` Hz.
        renderFrame(i);
        videoStatus.textContent = `Recording ${i + 1} / ${totalFrames}`;

        // Wait until the next frame's scheduled wall-clock slot. This
        // both gives MediaRecorder time to ingest the requested frame and
        // ensures the recorded video plays back at the intended FPS.
        const targetMs = t0 + (i + 1) * frameIntervalMs;
        const waitMs = Math.max(0, targetMs - performance.now());
        await new Promise((r) => setTimeout(r, waitMs));
      }
    } finally {
      // Give the auto-sampler one extra frame interval to capture the
      // final rendered state before we tear the track down — otherwise
      // the last 1–2 frames of motion may be missing from the file.
      await new Promise((r) => setTimeout(r, frameIntervalMs * 2));
      recorder.stop();
      await stopped;

      // Restore the user's original star angle and redraw the canvas so
      // the on-screen view matches what was there before recording.
      session.setStarAngle(savedAngleRad);
      draw();
    }

    if (chunks.length === 0) {
      videoStatus.textContent = "Recording produced no data.";
    } else {
      const blob = new Blob(chunks, { type: mime });
      const url = URL.createObjectURL(blob);
      const name = `${baseName}.${ext}`;
      triggerDownload(url, name);
      // 5s grace before revoking — gives the download dialog time to
      // resolve the blob URL before it's pulled out from under it.
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      videoStatus.textContent = `Saved ${name} (${(blob.size / 1024 / 1024).toFixed(1)} MB)`;
    }

    finish();
  });

  // --- ?bench=1 timing harness -------------------------------------------
  // Loads config 56 at zoom 0.5 with the star weave on (plus tiles + stars,
  // matching the native counting test), runs 120 scripted pan renders, times
  // each `session.render` call with performance.now() and shows the mean and
  // p95 in an overlay and in the console. A 1x1 `getImageData` after each
  // render forces the browser to flush queued canvas work, so "flushed" also
  // covers rasterisation; "render" is the wasm call alone.
  if (new URLSearchParams(location.search).get("bench") === "1") {
    const BENCH_CFG = 56;
    const BENCH_FRAMES = 120;
    const BENCH_WARMUP = 5;
    const overlay = document.createElement("pre");
    overlay.style.cssText =
      "position:fixed;right:8px;bottom:8px;margin:0;padding:8px 10px;" +
      "background:rgba(0,0,0,.8);color:#fff;font:12px/1.4 monospace;" +
      "z-index:9999;pointer-events:none;white-space:pre";
    overlay.textContent = "bench: running...";
    document.body.appendChild(overlay);

    const pct = (sorted, p) =>
      sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    const stats = (xs) => {
      const sorted = xs.slice().sort((a, b) => a - b);
      const mean = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      return { mean, p95: pct(sorted, 0.95), max: sorted[sorted.length - 1] };
    };
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

    const runBench = async () => {
      // Config 56, zoom 0.5, tiles + stars + star weave, no tile weave.
      switchConfig(BENCH_CFG);
      state.zoom = 0.5;
      state.panX = 0;
      state.panY = 0;
      state.showTiles = true;
      state.showStars = true;
      state.starWeave = true;
      state.tileWeave = false;
      session.setShowTiles(true);
      session.setShowStars(true);
      session.setShowStarWeave(true);
      session.setShowTileWeave(false);
      applyStateToDom();
      updateZoomReadout();

      const renderMs = [];
      const flushedMs = [];
      for (let i = 0; i < BENCH_WARMUP + BENCH_FRAMES; i++) {
        await nextFrame();
        // Scripted pan: a circle of radius 150 css px, one lap over the run.
        const a = (i / BENCH_FRAMES) * 2 * Math.PI;
        state.panX = 150 * Math.cos(a) - 150;
        state.panY = 150 * Math.sin(a);
        pushViewport();
        const t0 = performance.now();
        session.render(ctx);
        const t1 = performance.now();
        ctx.getImageData(0, 0, 1, 1);
        const t2 = performance.now();
        if (i >= BENCH_WARMUP) {
          renderMs.push(t1 - t0);
          flushedMs.push(t2 - t0);
        }
      }
      draw();
      const r = stats(renderMs);
      const f = stats(flushedMs);
      const text =
        `bench cfg ${BENCH_CFG} zoom 0.5 star weave, ${BENCH_FRAMES} frames, ` +
        `${window.innerWidth}x${window.innerHeight} @${canvasDpr()}x\n` +
        `render   mean ${r.mean.toFixed(2)} ms  p95 ${r.p95.toFixed(2)} ms  max ${r.max.toFixed(2)} ms\n` +
        `flushed  mean ${f.mean.toFixed(2)} ms  p95 ${f.p95.toFixed(2)} ms  max ${f.max.toFixed(2)} ms`;
      overlay.textContent = text;
      console.log(text);
    };
    runBench().catch((e) => {
      overlay.textContent = "bench failed: " + String(e);
      console.error(e);
    });
  }
}

main().catch((err) => {
  console.error(err);
  document.body.innerHTML =
    '<div style="padding:20px;color:#900">Failed to load WASM: ' +
    String(err) +
    "</div>";
});
