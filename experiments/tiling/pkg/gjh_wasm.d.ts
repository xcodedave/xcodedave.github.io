/* tslint:disable */
/* eslint-disable */

/**
 * The interactive tiling session exposed to JS.
 */
export class TilingSession {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Resolve a permalink payload and apply it in one call.
     */
    applyPermalink(hash: string): string | undefined;
    /**
     * Push a `state` JSON into the session with the exact setter sequence
     * the web app always used. Returns the `rosetteInfo` JSON when rosettes
     * are on.
     */
    applyState(json: string): string | undefined;
    /**
     * Short git commit hash of the rust-gomjauhogg revision this WASM was
     * built from (`+dirty` suffix when built off an uncommitted tree).
     * Baked in at build time by `build.rs`; surfaced as a tiny label in
     * the JS shell for deploy provenance.
     */
    static buildHash(): string;
    /**
     * The currently-selected config string (for display).
     */
    currentConfig(): string;
    /**
     * The web app's defaults table as JSON (the `state` object of `app.js`).
     * Rust owns it: `gjh_engine::web_state::default_web_state`.
     */
    static defaultState(): string;
    /**
     * Export the current view as an AutoCAD DXF (AC1015 / R2000) document.
     * Uses the same draw pipeline as `render`, so the geometry matches the
     * on-screen view. The output is ASCII DXF text — write it to disk as
     * `.dxf` and open in AutoCAD, BricsCAD, LibreCAD, FreeCAD, etc.
     */
    exportDxf(): string;
    /**
     * Exports exactly the current on-screen view (canvas size, pan and
     * zoom): the viewBox is the canvas centred on the origin and the root
     * transform is `translate(pan) scale(zoom)`. Uses the same draw pipeline
     * as `render`, with offsets stamped for the exported frame itself.
     */
    exportSvg(): string;
    /**
     * Generate a tilework palette from a seed: 12 "#rrggbb" strings in the
     * order background, tile3, tile4, tile6, tile8, tile12, star_fill,
     * interstitial, star_ribbon_fill, star_ribbon_stroke, tile_ribbon_fill,
     * tile_ribbon_stroke. A pure function of `seed`.
     */
    static generatePalette(seed: number): any[];
    /**
     * Returns the 91 library configs as a JS array of strings, one per
     * notation. Used to populate the dropdown.
     */
    static listConfigs(): any[];
    /**
     * Build a session for the given library config index. Panics in JS on
     * out-of-range index (the JS shell only ever passes indices it sourced
     * from `list_configs`).
     */
    constructor(config_idx: number);
    /**
     * Pick a uniformly-random palette from the curated set baked into the
     * WASM bundle and return it as `[star_fill, interstitial_fill,
     * ribbon_fill, ribbon_stroke]` — four `#rrggbb` strings the JS shell
     * drops directly into its colour inputs.
     */
    static randomPalette(): any[];
    /**
     * Imperatively draw the current state to a canvas 2D context. Must be
     * allocation-free per frame: the only heap traffic is the `Path2d`
     * cache rebuild inside `CanvasRenderer::begin`, which clears + rebuilds
     * once per cell polygon definition (small N).
     */
    render(ctx: CanvasRenderingContext2D): void;
    /**
     * Decode a permalink payload (URL hash without `#`) in web-compat mode.
     * Returns `{"state": ..., "hadStarColors": bool}` as JSON; throws on an
     * undecodable payload.
     */
    static resolveState(hash: string): string;
    /**
     * Lee's ideal code angles for the rosette-eligible tiles of the current
     * tiling at the current s, as a flat `[n, degrees, n, degrees, …]`
     * sorted by ascending n, with degrees = 90 − 180/n. Computed straight
     * from the cell polygons: independent of whether rosettes are on and of
     * the dirty flags.
     */
    rosetteIdealAngles(): Float64Array;
    /**
     * Rosette readout as JSON, e.g.
     * `{"on":true,"s":3,"eligible":{"6":1},"built":{"6":0},"fallback":{"6":1},"reasons":{"InnerDegenerate":1}}`.
     * Rebuilds the star layer first when it is dirty, so the readout is
     * never stale (for instance straight after a setter). With rosettes
     * off the count maps are empty.
     */
    rosetteInfo(): string;
    /**
     * Set the canvas background colour.
     */
    setBackground(r: number, g: number, b: number): void;
    /**
     * Switch to a different library config. Cell polygons are rebuilt;
     * star layer is rebuilt against them.
     */
    setConfig(config_idx: number): void;
    /**
     * Set the fill colour for the inter-star corner polygons — the
     * quadrilaterals that fill the space between adjacent inscribed stars
     * within each parent tile. Only visible when `show_stars` is on.
     */
    setInterstitialFillColor(r: number, g: number, b: number): void;
    /**
     * Turn the KS04 rosette design element on or off. Tiles where the
     * rosette is invalid at the current angle keep their Hankin star.
     */
    setRosette(on: boolean): void;
    /**
     * Rosette shoulder position h (MG' = h MG). Clamped to [0.2, 2];
     * non-finite values are ignored.
     */
    setRosetteH(h: number): void;
    /**
     * Rosette taper φ in radians. Clamped to ±45 degrees; non-finite values
     * are ignored.
     */
    setRosettePhi(radians: number): void;
    /**
     * Rosette ring count s: 2 or 3 (anything else is clamped to the
     * nearest).
     */
    setRosetteS(s: number): void;
    /**
     * Toggle the star-layer Cromwell weave.
     */
    setShowStarWeave(show: boolean): void;
    /**
     * Toggle whether Hankin stars are drawn on top of the cell tiling.
     * Cell polygons stay visible regardless.
     */
    setShowStars(show: boolean): void;
    /**
     * Toggle the tile-layer Cromwell weave. The first activation builds the
     * strand-trace + clipped ribbon polygons (one-shot O(E) cost); turning
     * it back on after a polygon change rebuilds lazily.
     */
    setShowTileWeave(show: boolean): void;
    /**
     * Toggle whether the base tiles (cell polygons) are drawn. When off, only
     * stars (if enabled) appear; useful for emphasising the Hankin overlay.
     */
    setShowTiles(show: boolean): void;
    /**
     * Update the Hankin star angle (radians). Marks the star layer dirty;
     * the actual rebuild is deferred to the next `render`/`export_svg`.
     */
    setStarAngle(radians: number): void;
    /**
     * Update the stroke width applied to star polygon outlines and the
     * star-weave ribbon half-width. Clamped to `≥ 0`.
     */
    setStarBandWidth(width: number): void;
    /**
     * Set the fill colour for star polygons.
     */
    setStarFillColor(r: number, g: number, b: number): void;
    /**
     * Set the fill colour of the star-layer ribbon body.
     */
    setStarRibbonFillColor(r: number, g: number, b: number): void;
    /**
     * Set the stroke colour of the star-layer ribbon rails.
     */
    setStarRibbonStrokeColor(r: number, g: number, b: number): void;
    /**
     * Update the stroke width applied to tile polygon outlines and the
     * tile-weave ribbon half-width. Clamped to `≥ 0`.
     */
    setTileBandWidth(width: number): void;
    /**
     * Set the fill colour for tiles with `edge_count` edges. Triggers a
     * per-frame re-paint; cell polygons / star layer are unaffected.
     */
    setTilePaletteColor(edge_count: number, r: number, g: number, b: number): void;
    /**
     * Set the fill colour of the tile-layer ribbon body. Only takes
     * visual effect when `show_tile_weave` is on. The matching
     * `tile_ribbon_stroke` colour also drives the tile polygon outline.
     */
    setTileRibbonFillColor(r: number, g: number, b: number): void;
    /**
     * Set the stroke colour of the tile-layer ribbon rails.
     */
    setTileRibbonStrokeColor(r: number, g: number, b: number): void;
    /**
     * Update the viewport. `pan_x`/`pan_y` are in canvas pixels (positive
     * values move the world to the right / down). `zoom` is multiplicative
     * over `WORLD_SCALE` — `zoom = 1.0` is the default scale.
     */
    setViewport(canvas_w: number, canvas_h: number, pan_x: number, pan_y: number, zoom: number): void;
    /**
     * Star center positions, in CSS-pixel screen coordinates (after pan/zoom).
     * Returned as a flat `[x0, y0, x1, y1, ...]` `Vec<f64>` (one pair per
     * stamped star instance). Each cell-polygon centroid is translated by
     * every lattice/fallback offset and then mapped through `view_transform`
     * so the consumer can hit-test against pointer positions directly.
     */
    starCenters(): Float64Array;
    /**
     * Sorted unique edge counts present in the current cell polygons. The
     * JS shell uses this to render one colour picker per shape kind.
     */
    tileShapeEdgeCounts(): Uint32Array;
    /**
     * Diagnostic counters for the most recent weave build, as a JSON string.
     * Shape: `{"tile_motif": {...} | null, "star_motif": {...} | null,
     * "rosette_weave_fallbacks": N}`, where N counts rosette tiles that fell
     * back to Hankin in the clamped-angle star weave (0 when not clamped).
     * `null` for a layer means its weave has not been built yet (it was
     * disabled, or no rebuild happened since session creation) or the
     * non-lattice fallback geometry is active (no weave is drawn there).
     */
    weaveStatsJson(): string;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_tilingsession_free: (a: number, b: number) => void;
    readonly tilingsession_applyPermalink: (a: number, b: number, c: number) => [number, number, number, number];
    readonly tilingsession_applyState: (a: number, b: number, c: number) => [number, number, number, number];
    readonly tilingsession_buildHash: () => [number, number];
    readonly tilingsession_currentConfig: (a: number) => [number, number];
    readonly tilingsession_defaultState: () => [number, number];
    readonly tilingsession_exportDxf: (a: number) => [number, number];
    readonly tilingsession_exportSvg: (a: number) => [number, number];
    readonly tilingsession_generatePalette: (a: number) => [number, number];
    readonly tilingsession_listConfigs: () => [number, number];
    readonly tilingsession_new: (a: number) => number;
    readonly tilingsession_randomPalette: () => [number, number];
    readonly tilingsession_render: (a: number, b: any) => void;
    readonly tilingsession_resolveState: (a: number, b: number) => [number, number, number, number];
    readonly tilingsession_rosetteIdealAngles: (a: number) => [number, number];
    readonly tilingsession_rosetteInfo: (a: number) => [number, number];
    readonly tilingsession_setBackground: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setConfig: (a: number, b: number) => void;
    readonly tilingsession_setInterstitialFillColor: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setRosette: (a: number, b: number) => void;
    readonly tilingsession_setRosetteH: (a: number, b: number) => void;
    readonly tilingsession_setRosettePhi: (a: number, b: number) => void;
    readonly tilingsession_setRosetteS: (a: number, b: number) => void;
    readonly tilingsession_setShowStarWeave: (a: number, b: number) => void;
    readonly tilingsession_setShowStars: (a: number, b: number) => void;
    readonly tilingsession_setShowTileWeave: (a: number, b: number) => void;
    readonly tilingsession_setShowTiles: (a: number, b: number) => void;
    readonly tilingsession_setStarAngle: (a: number, b: number) => void;
    readonly tilingsession_setStarBandWidth: (a: number, b: number) => void;
    readonly tilingsession_setStarFillColor: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setStarRibbonFillColor: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setStarRibbonStrokeColor: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setTileBandWidth: (a: number, b: number) => void;
    readonly tilingsession_setTilePaletteColor: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly tilingsession_setTileRibbonFillColor: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setTileRibbonStrokeColor: (a: number, b: number, c: number, d: number) => void;
    readonly tilingsession_setViewport: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly tilingsession_starCenters: (a: number) => [number, number];
    readonly tilingsession_tileShapeEdgeCounts: (a: number) => [number, number];
    readonly tilingsession_weaveStatsJson: (a: number) => [number, number];
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
