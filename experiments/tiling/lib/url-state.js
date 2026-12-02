// URL-hash state codec.
//
// Encode `state` as URL-safe base64(JSON) and decode back, so a hash makes
// each session a shareable permalink. Tiling identity is stored as its
// index into `TilingSession.listConfigs()` (single-byte) and other fields
// use compact key names to keep the URL short.
//
// Decoding lives in Rust (gjh-engine `decode_permalink`, exposed as
// `TilingSession.resolveState`): it is permissive (unknown keys ignored,
// missing keys keep the defaults, legacy `b` maps onto both widths). This file
// only builds permalinks for the UI.

function urlSafeBtoa(s) {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function encodeState(s) {
  const obj = {
    c: s.configIdx,
    a: s.angleDeg,
    tb: s.tileBandWidth,
    sb: s.starBandWidth,
    z: s.zoom,
    x: s.panX,
    y: s.panY,
    st: s.showTiles ? 1 : 0,
    ss: s.showStars ? 1 : 0,
    tw: s.tileWeave ? 1 : 0,
    sw: s.starWeave ? 1 : 0,
    hs: s.harmonicSnap ? 1 : 0,
    ro: s.showRosettes ? 1 : 0,
    rh: s.rosetteH,
    rp: s.rosettePhiDeg,
    rs: s.rosetteS,
    pal: s.tilePalette,
    sf: s.starFill,
    bw: s.interstitialFill,
    srf: s.starRibbonFill,
    srs: s.starRibbonStroke,
    trf: s.tileRibbonFill,
    trs: s.tileRibbonStroke,
    bg: s.background,
  };
  return urlSafeBtoa(JSON.stringify(obj));
}
