// Viewport materials. World is Z-up and millimetres (same as the solver).

import * as THREE from 'three';
import { PATTERN_GLSL, POWDER_GLSL, patternDepthMm, patternIndex, type PatternId } from './patterns';
import { CURVE_H, CURVE_REACH, CURVE_W, TIG_CURVE_GLSL, TIG_JOINT_GLSL, TIG_PITCH_GLSL, curveAtlas } from './tigBand';

// s69: Wrapped's seam curves for the per-pixel weld (tigBand curveAtlas).
const curveTex = new THREE.DataTexture(curveAtlas.data, CURVE_W, CURVE_H, THREE.RGBAFormat, THREE.FloatType);
curveTex.minFilter = curveTex.magFilter = THREE.NearestFilter;
curveTex.generateMipmaps = false;
curveTex.needsUpdate = true;
curveAtlas.onChange = () => { curveTex.needsUpdate = true; };
const curveUniform = { value: curveTex };

// Session 41: a shader can leave the odd pixel NaN (the weld shading at a few
// grazing angles: 3 pixels in a reflection view of the Full Blown letters).
// On screen that is one black pixel; but "Pieces reflect each other" blurs a
// piece's reflection view (PMREM), which spreads one NaN over all of it: the
// peg and the strings rendered black. Every lit material ends here, so a NaN
// becomes black at the pixel it starts in and good pixels are untouched.
if (!THREE.ShaderChunk.opaque_fragment.includes('isnan')) {
  THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace(
    'gl_FragColor = vec4( outgoingLight',
    'if ( any( isnan( outgoingLight ) ) ) outgoingLight = vec3( 0.0 );\ngl_FragColor = vec4( outgoingLight',
  );
}

const overlayVertex = /* glsl */ `
  attribute float crease;
  attribute float contact;
  attribute float risk;
  varying float vRisk;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrease;
  varying float vContact;
  varying float vZ;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vZ = position.z;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vCrease = crease;
    vContact = contact;
    vRisk = risk;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const overlayFragment = /* glsl */ `
  uniform int mode;          // 0 zebra, 1 height, 2 crease, 3 contact, 4 split risk, 5 bulge
  varying float vRisk;
  uniform float stripes;
  uniform vec2 zRange;
  uniform float creaseMin;
  uniform float creaseMax;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrease;
  varying float vContact;
  varying float vZ;

  // Perceptual-ish ramp: deep blue → teal → warm white.
  vec3 ramp(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 a = vec3(0.10, 0.16, 0.42);
    vec3 b = vec3(0.12, 0.62, 0.70);
    vec3 c = vec3(0.98, 0.86, 0.55);
    vec3 d = vec3(1.0, 0.98, 0.94);
    if (t < 0.4) return mix(a, b, t / 0.4);
    if (t < 0.8) return mix(b, c, (t - 0.4) / 0.4);
    return mix(c, d, (t - 0.8) / 0.2);
  }

  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(cameraPosition - vWorldPos);
    float lambert = clamp(dot(n, v), 0.0, 1.0);
    vec3 col;
    if (mode == 0) {
      // Zebra: stripes reflected off the surface — kinks in the stripes are kinks in the form.
      // Stripes fixed to the camera (s72, Guy): measured on the reflection's
      // up-down in view space. Stripes fixed to the world (r.z) could not see
      // any bend about an upright axis (a box's vertical corners): there the
      // normal has no up part and r.z stays the same however it turns.
      vec3 r = mat3(viewMatrix) * reflect(-v, n);
      float a = asin(clamp(r.y, -1.0, 1.0)) / 3.14159265 * stripes;
      float k = sin(a * 6.2831853);
      float aa = max(fwidth(k), 1e-4);
      float s = smoothstep(-aa, aa, k);
      col = mix(vec3(0.02), vec3(0.96), s);
      gl_FragColor = vec4(col, 1.0);
      return;
    } else if (mode == 1) {
      // Height from the seam (the piece's own z = 0, before it is set on the
      // floor): dark at the weld, warm white at the top of each sheet.
      col = ramp(abs(vZ) / max(max(-zRange.x, zRange.y), 1e-6));
    } else if (mode == 2) {
      // creaseMax adapts to the piece on screen, so even a gently creased
      // piece shows its main crease; the strongest folds run hot to white.
      float t = clamp((vCrease - creaseMin) / max(creaseMax - creaseMin, 1e-6), 0.0, 1.0);
      col = mix(vec3(0.16, 0.18, 0.21), vec3(0.95, 0.36, 0.16), smoothstep(0.15, 0.6, t));
      col = mix(col, vec3(1.0, 0.93, 0.72), smoothstep(0.6, 1.0, t));
    } else if (mode == 4) {
      // Split risk: green (as cut) through yellow to orange as the metal is
      // stretched towards its limit; red past it (likely to split). Welds have
      // the lower limit. Square-root scale (Guy, session 28: it read all green
      // then suddenly yellow), so a few percent of stretch already shows.
      float t = max(vRisk, 0.0);
      float q = sqrt(clamp(t, 0.0, 1.0));
      col = mix(vec3(0.24, 0.46, 0.33), vec3(0.97, 0.84, 0.24), smoothstep(0.0, 0.7, q));
      col = mix(col, vec3(1.0, 0.55, 0.16), smoothstep(0.7, 1.0, q));
      float aa = max(fwidth(t), 1e-4);
      col = mix(col, vec3(0.93, 0.17, 0.12), smoothstep(1.0 - aa, 1.0 + aa, t));
    } else if (mode == 5) {
      // Bulge (solids): out orange, in blue, grey where the panel hasn't moved
      // (vRisk carries the signed share of the largest move).
      float t = clamp(vRisk, -1.0, 1.0);
      vec3 grey = vec3(0.23, 0.25, 0.29);
      col = t < 0.0 ? mix(grey, vec3(0.29, 0.64, 1.0), -t) : mix(grey, vec3(1.0, 0.62, 0.24), t);
    } else {
      col = mix(vec3(0.22, 0.24, 0.27), vec3(0.98, 0.72, 0.36), clamp(vContact, 0.0, 1.0));
    }
    gl_FragColor = vec4(col * (0.35 + 0.65 * lambert), 1.0);
  }
`;

// ── TIG weld band ──────────────────────────────────────────────────────────
// Every point carries `tig` — its distance (mm, flat pattern) from the TIG
// weld round the outline and holes — and `tigS`, how far along that weld it
// is (mm). Mode 0 (bare stainless finishes): the weld as welded, before
// passivating. Mode 1 (PVD, iridescent, heat tint): the welding has burnt the
// coating off — a bare polished stainless seam blending into the colour.
// Both: the seam itself is a rounded fillet (shading), so its edge catches
// the light instead of meeting in a knife-sharp line.
const tigVertexHead = `attribute float tig;
attribute float tigS;
attribute vec4 tigEnd;
varying vec4 vTigEnd;
attribute vec4 tigJ;
attribute vec4 tigR1;
attribute vec4 tigR2;
attribute vec4 tigR3;
attribute vec4 tigB;
varying vec4 vTigB;
varying vec4 vTigJ;
varying vec4 vTigR1;
varying vec4 vTigR2;
varying vec4 vTigR3;
uniform vec2 patSpan;
uniform float tigMethod;
varying vec2 vPatFlat;
varying float vTig;
varying float vTigS;
varying vec3 vTigPos;
`;
/** The weathering's noise (also used by the KeyShot bake, io/bake.ts). */
export const WEATHER_NOISE_GLSL = /* glsl */ `
float wHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float wNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y);
}
float wFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * wNoise(p); p = p * 2.07 + 5.3; a *= 0.5; }
  return v;
}
`;
const tigFragmentHead = PATTERN_GLSL + POWDER_GLSL + `
varying vec2 vPatFlat;
uniform float weather;
uniform float weatherKind;
${WEATHER_NOISE_GLSL}uniform float candyOn;
uniform vec3 candyColor;
uniform float candyDepth;
uniform float tigOn;
uniform int tigMode;
uniform int tigRev;
uniform float tigMethod;
uniform float tigThick;
uniform float tigScale;
uniform float tigFillet;
varying float vTig;
varying float vTigS;
varying vec3 vTigPos;
varying vec4 vTigEnd;
varying vec4 vTigJ;
varying vec4 vTigR1;
varying vec4 vTigR2;
varying vec4 vTigR3;
varying vec4 vTigB;
${TIG_JOINT_GLSL}${TIG_CURVE_GLSL}float tigHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
// Smooth value noise, 0–1.
float tigNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(tigHash(i), tigHash(i + vec3(1, 0, 0)), f.x), mix(tigHash(i + vec3(0, 1, 0)), tigHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(tigHash(i + vec3(0, 0, 1)), tigHash(i + vec3(1, 0, 1)), f.x), mix(tigHash(i + vec3(0, 1, 1)), tigHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
// Tilt the normal by a height field h (mm) using screen-space derivatives
// (bump mapping without a texture). Unnormalised position derivatives keep h
// in real millimetres whatever the zoom.
vec3 tigBump(vec3 pos, vec3 n, float h, float faceDir) {
  vec3 sx = dFdx(pos);
  vec3 sy = dFdy(pos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
// Slope of smoothstep(a, b, x) with respect to x.
float tigSsD(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return 6.0 * t * (1.0 - t) / (b - a);
}
// The same, given the height's change one pixel right (dhx) and up (dhy).
vec3 patBumpD(vec3 pos, vec3 n, float dhx, float dhy, float faceDir) {
  vec3 sx = dFdx(pos);
  vec3 sy = dFdy(pos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - grad);
}
`;
// Profile read off Guy's photos of unpassivated TIG edge welds (brushed and
// mirror sheet), distances in mm from the seam:
//   0–2.6   bead: domed, with stacked crescent ripples along it; lumpy,
//           bronze-grey with temper colours catching on the ripples
//   ~2.8    a thin dark line where the bead stops
//   3–4.6   a narrow bright line: blue → magenta → gold
//   4.6–13  a broad soft straw/tan glow, fading; its width wanders with the
//           heat input along the weld
// The colours are an oxide film (interference), so besides the painted
// colours a real thin film runs over the zone, thickest at the bead: that is
// what gives the slight shimmer as the view changes.
const tigFragment = /* glsl */ `
  float tigKeep = 1.0;   // iridescence kept (coated: burnt off at the seam)
  float tigCoat = 1.0;   // clear-coat kept
  float tigAniso = 1.0;  // brushed grain kept
  float tigShade = 1.0;  // light reaching the bead in the seam's crease
  float tigIri = -1.0;   // >= 0: weld oxide film strength (replaces the finish's)
  float tigNm = 0.0;     // weld oxide film thickness, nm
  if (tigOn > 0.5) {
    // Near a seam joint (a corner where welds meet, or a free end): the true
    // distance per pixel (s67: the blended distance drew a flat block at box
    // corners and ends the shape of the triangles).
    float tigD, tigSj, tigDS;
    vec4 tigCrown = vec4(0.0); // Wrapped per pixel: crown (view) and half angle
    // Wrapped's tigB.w is the panels' half angle, not a correction.
    if (tigMethod > 2.5 && vTigEnd.z > 0.5) {
      // Wrapped (s69): measured per pixel from the seam curves, nothing
      // blended across triangles (corners round like a CAD model's).
      float cd, cs;
      vec4 cr;
      if (tigCurveD(vTigPos, int(vTigEnd.z + 0.5) - 1, cd, cs, cr)) {
        tigD = cd;
        tigSj = cs;
        if (dot(cr.xyz, cr.xyz) > 0.25) tigCrown = vec4(normalize(mat3(vTigR1.xyz, vTigR2.xyz, vTigR3.xyz) * cr.xyz), cr.w);
      }
      else { tigD = max(vTig, ${CURVE_REACH.toFixed(1)}); tigSj = vTigS; }
      tigDS = tigD;
    } else if (tigMethod > 0.5) tigJoint(vTig, vTigS, tigMethod > 2.5 ? 0.0 : vTigB.w, tigD, tigSj, tigDS);
    else {
      // Shading (the original method, kept as it was): past a seam's free
      // end, the true distance to the end.
      tigD = vTigEnd.w < 0.0 ? min(vTig, length(vTigEnd.xyz)) : vTig;
      tigSj = vTigS;
      tigDS = tigD;
    }
    float d = tigD / tigScale;
    vec3 viewPos = -vViewPosition;
    if (tigCrown.w > 0.01) {
      // Wrapped (s69): a round weld edge built from the curve's crown, not
      // the triangles' normals: the normal turns from the crown at the seam
      // to the panel's across the bead (CAD-style, whatever the mesh).
      float rr = max(tigFillet, 2.6) * tigScale;
      float f = smoothstep(0.0, 1.0, clamp(tigD / rr, 0.0, 1.0));
      normal = normalize(mix(tigCrown.xyz, normal, f));
    } else if (tigFillet > 0.0 && d < tigFillet * 1.6) {
      vec3 wn = transformDirectionByInverseViewMatrix(normal, viewMatrix);
      float hl = length(wn.xy);
      if (hl > 0.05) {
        vec3 outward = vec3(wn.xy / hl, 0.0);
        float total = acos(clamp(dot(wn, outward), -1.0, 1.0));
        float f = clamp(d / max(tigFillet * total, 1e-3), 0.0, 1.0);
        vec3 fn = normalize(mix(outward, wn, f));
        normal = normalize((viewMatrix * vec4(fn, 0.0)).xyz);
      }
    }
    // Rev B: with Show thickness, the cut edge (a strip 2t high, all at the
    // weld in the flat pattern) gets its own distance: how far up or down
    // from the seam's middle, so the bead rounds over the edge and its
    // ripples arc across it. On the sheets this adds t.
    float dRaw = tigD;
    if (tigRev >= 1 && tigThick > 0.0) {
      dRaw = tigD + tigThick * clamp(abs(vTigPos.z) / tigThick, 0.0, 1.0);
      d = dRaw / tigScale;
    }
    // Weld styles B, C, D share one rounded bead; these set them apart.
    //   B dark oxide, drifting colour; C clean bright TIG (silver crown,
    //   crisp ripples); D fused edge (thin sheet, no filler: narrow smooth
    //   rim, strong drifting rainbow beside it).
    float sAmp = tigRev == 2 ? 0.045 : tigRev == 3 ? 0.008 : 0.025;
    float sArc = tigRev == 2 ? 0.4 : 0.32;
    float sW = max(tigThick + (tigRev == 2 ? 0.9 : tigRev == 3 ? 0.3 : 0.6), tigRev == 3 ? 1.2 : 1.8);
    float sRound = tigRev == 3 ? 1.0 : 1.25;
    // Half-round across the cut edge: the slope (per mm of dRaw), steep at
    // its sides, a slight toe where it meets the sheet; eased off far away.
    float xb = dRaw / sW;
    float S = sRound * xb / sqrt(max(1.0 - 0.64 * xb * xb, 0.2)) * (1.0 - smoothstep(1.0, 1.3, xb));
    S *= 1.0 - smoothstep(0.15, 0.4, fwidth(dRaw) / sW);
    // Wrapped (s68): the bead is its own swept geometry (tigJ.w -2e4); the
    // panels under it keep only the tint, no bead shape of their own.
    // (Off while the tube is off: tigBand WRAPPED_TUBE.)
    float tigOwnBead = 1.0;
    S *= tigOwnBead;
    if (tigMode == 0) {
      float wander = tigNoise(vTigPos / 35.0);              // slow change along the weld
      float mottle = tigNoise(vTigPos / 1.3);               // bead lumps
      // The bright line and halo sit a little further out where more heat went in.
      float e = d / (0.8 + 0.45 * wander);
      float isBead = (1.0 - smoothstep(2.2, 2.7, e)) * tigOwnBead;

      // Bead shape: a low dome, crescent ripples (each one a frozen edge of
      // the weld pool, trailing back from the centre), and small lumps.
      // Evenly spaced pulses, all the same crescent (curve from the plain
      // distance, so the heat wander doesn't bend some more than others).
      float pitch = ${TIG_PITCH_GLSL};
      // Gentle arcs: much more curve and neighbouring ripples close into ovals.
      float phase = (tigSj - 0.18 * d * d) / pitch;
      // Each ripple rises gently and drops away a little more steeply.
      float ripple = 0.5 + 0.5 * sin(6.2831853 * (phase + 0.12 * sin(6.2831853 * phase)));
      // Fade only when the ripples themselves get too fine to draw — judged
      // along the weld, so a bead seen edge-on (where the across-the-bead part
      // of the phase changes fast) doesn't lose its ripples in patches.
      // Gone before they are ~5 pixels apart: finer than that they shimmer
      // into uneven stripes.
      float fade = 1.0 - smoothstep(0.1, 0.2, fwidth(tigSj / pitch));
      float u = clamp(e / 2.6, 0.0, 1.0);
      float dome = 0.35 * (1.0 - u * u);
      if (tigRev >= 1) {
        // Weld Rev B (session 32). Slope worked out from the profile (no
        // per-2x2-pixel steps), chained through the smoothly interpolated
        // distance and along-weld position. Ripples as a hand-laid weld:
        // each a crisp crest (quick rise, long fall back), spacing and
        // height varying a little, arcs curving more across the bead.
        float k = 0.8 + 0.45 * wander;
        float cB = sArc;
        float pB = (tigSj + 0.25 * pitch * tigNoise(vec3(tigSj / 9.0, 3.1, 0.0)) - cB * d * d) / pitch;
        float f = fract(pB);
        float lift = 0.85 + 0.3 * tigHash(vec3(floor(pB), 1.7, 0.0));
        float a = 0.35;
        float r, dr;
        if (f < a) { float t = f / a; r = t * t * (3.0 - 2.0 * t); dr = 6.0 * t * (1.0 - t) / a; }
        else { float t = (f - a) / (1.0 - a); r = 1.0 - t * t * (3.0 - 2.0 * t); dr = -6.0 * t * (1.0 - t) / (1.0 - a); }
        float A = sAmp * fade * lift * (1.0 - smoothstep(0.05, 0.1, fwidth(tigSj / pitch))) * tigOwnBead;
        float dU = e < 2.6 ? 1.0 / (2.6 * k) : 0.0;
        // A properly rounded bead (half-round across the cut edge), so its
        // crown carries one highlight; ripples only on the crown, gone
        // before the bead turns onto the sheet.
        // Half-round across the cut edge (Wb: the bead's half width, mm of
        // dRaw): steep at its sides, a slight toe where it meets the sheet.
        float crown = 1.0 - smoothstep(0.2, 0.5, u);
        float hd = -tigSsD(2.2, 2.7, e) / k * (A * crown * r)
          + isBead * A * (-tigSsD(0.2, 0.5, u) * dU * r + crown * dr * (-2.0 * cB * d / pitch));
        float hs = isBead * A * crown * dr / pitch;
        float hv = hd / tigScale - S;
        normal = patBumpD(viewPos, normal, hv * dFdx(dRaw) + hs * dFdx(tigSj), hv * dFdy(dRaw) + hs * dFdy(tigSj), faceDirection);
        // Tone follows the crests only gently: the shape does the work.
        ripple = mix(0.5, r, 0.4 * fade * crown);
      } else {
        float h = isBead * (dome + fade * 0.035 * ripple);
        normal = tigBump(viewPos, normal, h, faceDirection);
      }

      // Bead colour: bronze-grey, darker in the ripple troughs, temper
      // colours (gold / blue-grey) catching on the crests.
      vec3 bead = mix(vec3(0.30, 0.25, 0.22), vec3(0.42, 0.34, 0.26), ripple * fade);
      bead = mix(bead, vec3(0.30, 0.31, 0.40), 0.5 * mottle);
      // Outward from the bead.
      vec3 c = bead;
      c = mix(c, vec3(0.22, 0.19, 0.22), smoothstep(2.4, 2.8, e));  // dark line
      c = mix(c, vec3(0.26, 0.40, 0.86), smoothstep(2.8, 3.2, e));  // blue
      c = mix(c, vec3(0.66, 0.28, 0.55), smoothstep(3.3, 3.8, e));  // magenta
      c = mix(c, vec3(0.92, 0.66, 0.30), smoothstep(3.8, 4.4, e));  // gold
      c = mix(c, vec3(0.72, 0.54, 0.36), smoothstep(4.4, 5.6, e));  // bronze-tan
      c = mix(c, vec3(0.82, 0.72, 0.52), smoothstep(5.6, 9.0, e));  // straw
      float w = 1.0 - smoothstep(8.0, 14.0, e);
      // Painted colour carries most of the hue, the film adds the shimmer.
      vec3 base = mix(diffuseColor.rgb, vec3(0.74, 0.72, 0.68), 0.5);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, c, mix(0.6, 1.0, isBead)), w);
      // Oxide film: thick at the bead, thinning outward (thinner = straw).
      // (Even on the bead: a film that varied with the lumps drew oil-like rings.)
      tigNm = mix(15.0 + 105.0 * exp(-(e - 2.6) / 1.4), 112.0 + 12.0 * wander, isBead);
      tigIri = w * mix(0.75, 0.2, isBead);

      // Surface: an unpassivated weld never keeps the sheet's polish. The
      // bead is re-melted metal (no grain, no clear-coat), glinting on the
      // ripple crests; the oxide skin beside it is hazy — roughest by the
      // bead, easing back to the sheet's own finish as the tint fades.
      float haze = mix(0.24, 0.09, smoothstep(2.6, 8.0, e)) + 0.04 * (wander - 0.5);
      roughnessFactor = mix(roughnessFactor, max(roughnessFactor, haze), w);
      roughnessFactor = mix(roughnessFactor, mix(0.42, 0.24, ripple * fade) + 0.12 * mottle, isBead);
      // Weld scale is partly oxide: less mirror-like than the sheet.
      metalnessFactor = mix(metalnessFactor, 0.45, isBead);
      // The bead sits in the crease where the two sheets meet: a little shaded.
      tigShade = mix(1.0, 0.5 + 0.2 * mottle, isBead);
      if (tigRev >= 1) {
        // Rev B (session 32, Guy's photos, idealised): a dark oxide bead
        // whose colour drifts slowly along the weld (copper, plum, blue-grey,
        // gold), smooth enough that the round bead shows one narrow highlight
        // along its crown; the oxide film (rainbow) thickens and thins with
        // the same drift, on the bead and in the bands beside it.
        // Long, gentle blends (Guy): changes over ~10 cm, overlapping.
        float hue = smoothstep(0.15, 0.85, 0.8 * tigNoise(vec3(tigSj / 95.0, 7.3, 0.0)) + 0.2 * tigNoise(vec3(tigSj / 40.0, 2.9, 0.0)));
        vec3 ox = mix(vec3(0.36, 0.21, 0.13), vec3(0.32, 0.18, 0.25), smoothstep(0.1, 0.42, hue));
        ox = mix(ox, vec3(0.20, 0.25, 0.36), smoothstep(0.32, 0.66, hue));
        ox = mix(ox, vec3(0.45, 0.34, 0.17), smoothstep(0.58, 0.92, hue));
        vec3 beadC = ox * (0.62 + 0.14 * ripple);
        float beadR = 0.3;
        float beadIri = 0.18;
        float bandNm = 0.8 + 0.5 * hue;
        float bandIri = 0.75;
        if (tigRev == 2) {
          // C: well shielded: a bright silver crown, warming to gold and a
          // little blue at the bead's toes; crisp, glossier.
          float toe = smoothstep(0.2, 0.85, u);
          beadC = mix(vec3(0.74, 0.72, 0.69), vec3(0.66, 0.5, 0.27), toe);
          beadC = mix(beadC, vec3(0.34, 0.4, 0.62), smoothstep(0.75, 1.0, u)) * (0.85 + 0.25 * ripple);
          beadR = 0.17;
          beadIri = 0.08;
          bandNm = 0.9 + 0.2 * hue;
        } else if (tigRev == 3) {
          // D: fused edge, no filler: copper / plum / gold rim (no blue-grey),
          // the rainbow beside it stronger and drifting further.
          vec3 oxD = mix(vec3(0.42, 0.24, 0.14), vec3(0.36, 0.2, 0.3), smoothstep(0.15, 0.5, hue));
          oxD = mix(oxD, vec3(0.5, 0.38, 0.18), smoothstep(0.55, 0.9, hue));
          beadC = oxD * 0.8;
          beadR = 0.22;
          beadIri = 0.3;
          bandNm = 0.6 + 0.9 * hue;
          bandIri = 0.95;
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, beadC, isBead);
        roughnessFactor = mix(roughnessFactor, beadR + 0.04 * mottle, isBead);
        metalnessFactor = mix(metalnessFactor, tigRev == 2 ? 1.0 : 0.9, isBead);
        tigNm = mix(tigNm * bandNm, 110.0 + 90.0 * hue, isBead);
        tigIri = w * mix(bandIri, beadIri, isBead);
        tigShade = mix(1.0, tigRev == 2 ? 0.95 : 0.85, isBead);
      }
      tigCoat = 1.0 - w;
      tigAniso = 1.0 - max(isBead, 0.5 * w);
    } else if (tigMode == 1) {
      float bare = 1.0 - smoothstep(3.0, 6.0, d);
      // Styles B-D: the bare seam is rounded over the edge too.
      if (tigRev >= 1) normal = patBumpD(viewPos, normal, -S * dFdx(dRaw), -S * dFdy(dRaw), faceDirection);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.87, 0.89), bare);
      roughnessFactor = mix(roughnessFactor, tigRev >= 1 ? 0.07 : 0.09, bare);
      tigKeep = 1.0 - bare;
    } else {
      // Powder coat / candy put on after welding: the bead's shape under the
      // paint (softened by it), the paint's own colour.
      float u = clamp(d / 2.6, 0.0, 1.0);
      float isP = 1.0 - smoothstep(2.2, 2.9, d);
      if (tigRev >= 1) {
        float hv = (-tigSsD(2.2, 2.9, d) * 0.3 * (1.0 - u * u) + isP * 0.3 * (d < 2.6 ? -2.0 * u / 2.6 : 0.0)) / tigScale;
        normal = patBumpD(viewPos, normal, hv * dFdx(dRaw), hv * dFdy(dRaw), faceDirection);
      } else {
        float h = isP * 0.3 * (1.0 - u * u);
        normal = tigBump(viewPos, normal, h, faceDirection);
      }
    }
  } else if (tigMethod > 2.5 && vTigEnd.z > 0.5) {
    // Welds off, Wrapped (s69, Guy): no bead or tint, but the welded edges
    // still a clean round fillet (Weld fillet radius) from the seam curves,
    // per pixel, whatever the triangles.
    float cd, cs;
    vec4 cr;
    if (tigCurveD(vTigPos, int(vTigEnd.z + 0.5) - 1, cd, cs, cr) && dot(cr.xyz, cr.xyz) > 0.25) {
      vec3 cv = normalize(mat3(vTigR1.xyz, vTigR2.xyz, vTigR3.xyz) * cr.xyz);
      float f = clamp(cd / max(tigFillet, 0.3), 0.0, 1.0);
      normal = normalize(mix(cv, normal, f));
    }
  } else if (tigThick > 0.0) {
    // Welds off (session 32): the cut edge (Show thickness) is still the
    // fused edge of two sheets, so shade it as a half-round nose rather than
    // a flat strip (it read as flat coloured tape on coloured finishes).
    float dRaw = vTig + tigThick * clamp(abs(vTigPos.z) / tigThick, 0.0, 1.0);
    float sW = max(tigThick + 0.6, 1.8);
    float xb = dRaw / sW;
    float S = 1.25 * xb / sqrt(max(1.0 - 0.64 * xb * xb, 0.2)) * (1.0 - smoothstep(1.0, 1.3, xb));
    S *= 1.0 - smoothstep(0.15, 0.4, fwidth(dRaw) / sW);
    normal = patBumpD(-vViewPosition, normal, -S * dFdx(dRaw), -S * dFdy(dRaw), faceDirection);
  }
`;

export interface TigUniforms {
  tigOn: { value: number };
  weather: { value: number };
  weatherKind: { value: number };
  tigMode: { value: number };
  /** Weld look revision: 0 = Rev A (screen-space bump), 1 = Rev B (smooth). */
  tigRev: { value: number };
  /** Weld method (FinishOpts.weldMethod): 0 the original, 3 Wrapped. */
  tigMethod: { value: number };
  /** Sheet thickness drawn in the mesh (Show thickness), mm; 0 = none. */
  tigThick: { value: number };
  /** Widths × this (1 = as in Guy's reference photos, ~1 mm sheet). */
  tigScale: { value: number };
  /** Radius of the rounded weld edge, mm (Weld fillet radius setting). */
  tigFillet: { value: number };
  /** Pressed pattern: index + 1 in PATTERNS (0 = none), repeat (mm), raised
   *  height (mm), angle (radians), polished tops (0/1), and mm per UV unit. */
  patId: { value: number };
  patSize: { value: number };
  patDepth: { value: number };
  patAngle: { value: number };
  patTops: { value: number };
  patNeg: { value: number };
  patLevel: { value: number };
  /** Powder-coat texture (0 smooth, 1 fine, 2 hammertone). */
  powTex: { value: number };
  /** Candy: on, its colour (linear), how deep (the exponent face-on). */
  candyOn: { value: number };
  candyColor: { value: THREE.Color };
  candyDepth: { value: number };
  patSpan: { value: THREE.Vector2 };
}

function withTig(sh: THREE.WebGLProgramParametersWithUniforms, u: TigUniforms) {
  Object.assign(sh.uniforms, u);
  sh.uniforms.tigCurve = curveUniform;
  sh.vertexShader = tigVertexHead + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  vTig = tig;
  vTigS = tigS;
  vTigEnd = tigEnd;
  vTigJ = tigJ;
  vTigR1 = tigR1;
  vTigR2 = tigR2;
  vTigR3 = tigR3;
  // Wrapped per pixel (s69): the joint rays are not read; they carry the
  // object-to-view turn instead, for the crown read off the curves.
  if (tigMethod > 2.5 && tigEnd.z > 0.5) {
    vTigR1 = vec4(normalMatrix[0], 0.0);
    vTigR2 = vec4(normalMatrix[1], 0.0);
    vTigR3 = vec4(normalMatrix[2], 0.0);
  }
  vTigB = vec4(normalMatrix * tigB.xyz, tigB.w);
  vTigPos = transformed;
  vPatFlat = uv * patSpan;`);
  sh.fragmentShader = tigFragmentHead + sh.fragmentShader;
}

// Pressed pattern (patterns.ts): the surface bumped by its height field in
// real millimetres (no tangents needed: screen-space derivatives, like the
// weld bead), faded out before the repeat gets too fine to draw. Polished
// tops: the raised parts polished back to bright bare steel, the colour left
// in the hollows (two-tone catalogue sheets).
const patternFragment = /* glsl */ `
  float patKeep = 1.0;   // coating / grain kept (gone on polished tops)
  vec2 pdh = vec2(0.0);  // height change (mm) one pixel right / up
  float ph = 0.0;
  float pfade = 0.0;
  if (patId > 0) {
    ph = patHeight(vPatFlat);
    float cells = length(fwidth(vPatFlat)) / max(patSize, 0.05);
    pfade = 1.0 - smoothstep(0.12, 0.3, cells);
    // Slope across the flat sheet from the pattern itself (smooth at every
    // pixel; the 2x2-pixel derivative of the height drew stair-steps), then
    // onto the screen through how the flat sheet lies there.
    float pe = 0.01 * patSize;
    vec2 pg = vec2(patHeight(vPatFlat + vec2(pe, 0.0)) - ph, patHeight(vPatFlat + vec2(0.0, pe)) - ph) / pe;
    float pk = patDepth * pfade;
    pdh += pk * vec2(dot(pg, dFdx(vPatFlat)), dot(pg, dFdy(vPatFlat)));
  }
  if (powTex > 0.5) {
    // Powder-coat texture: fine sand, or hammertone dimples.
    float sc = powTex < 1.5 ? 0.3 : 5.0;
    float amp = powTex < 1.5 ? 0.02 : 0.1;
    float ff = 1.0 - smoothstep(0.15, 0.4, length(fwidth(vPatFlat)) / sc);
    float pe2 = 0.02 * sc;
    float h0 = powHeight(vPatFlat, powTex);
    vec2 g2 = vec2(powHeight(vPatFlat + vec2(pe2, 0.0), powTex) - h0, powHeight(vPatFlat + vec2(0.0, pe2), powTex) - h0) / pe2;
    pdh += amp * ff * vec2(dot(g2, dFdx(vPatFlat)), dot(g2, dFdy(vPatFlat)));
  }
  if (pdh.x != 0.0 || pdh.y != 0.0) normal = patBumpD(-vViewPosition, normal, pdh.x, pdh.y, faceDirection);
  if (patId > 0) {
    if (patTops > 0.5) {
      // Too fine to see: the average share of tops instead of shimmering.
      float top = mix(0.5, patPolish(ph), pfade);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.87, 0.89), top);
      roughnessFactor = mix(roughnessFactor, 0.05, top);
      patKeep = 1.0 - top;
    }
  }
  if (candyOn > 0.5) {
    // Candy: coloured glass over the metal. Light crosses it twice, and
    // further at a slant, so the colour deepens towards the edges.
    float ndv = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.12, 1.0);
    diffuseColor.rgb *= pow(candyColor, vec3(candyDepth / ndv));
  }
`;

// Weathering (session 39, Guy: "a very slight amount"): blotches (tens of
// mm) and fine speckle in the flat sheet's millimetres, a little more near
// the welds. What it adds depends on the metal: copper alloys darken warmly
// and take faint verdigris; stainless takes tea staining (brown speckle);
// mild steel / cast iron a rust bloom; the rest a dull uneven oxide. Even at
// full it stays well short of the Patina materials.
export const weatherFragment = /* glsl */ `
  if (weather > 0.001) {
    // Full = slightly aged, never the heavy patinas (Guy: "a very slight amount").
    float w = weather * 0.7;
    float big = wFbm(vPatFlat / 70.0);
    float fine = wFbm(vPatFlat / 3.5 + 13.1);
    float weld = 1.0 - smoothstep(0.0, 30.0, vTig);
    float blot = smoothstep(0.62 - 0.22 * w, 0.82 - 0.12 * w, big * 0.85 + fine * 0.3 + weld * 0.2) * w;
    float spk = smoothstep(0.74 - 0.08 * w, 0.84, fine) * w;
    if (weatherKind < 0.5) {
      // Copper, bronze, brass: warm darkening all over, verdigris in patches.
      diffuseColor.rgb *= mix(1.0, 0.62, w * (0.45 + 0.55 * big));
      float g = blot * 0.45;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.27, 0.15), g);
      roughnessFactor = mix(roughnessFactor, 0.8, max(g, w * 0.25));
      metalnessFactor = mix(metalnessFactor, 0.15, g);
    } else if (weatherKind < 1.5) {
      // Stainless: tea staining, brown speckle and faint blotches.
      float g = max(blot * 0.15, spk * 0.55);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.16, 0.06), g);
      roughnessFactor = mix(roughnessFactor, 0.6, max(g, w * 0.1));
      metalnessFactor = mix(metalnessFactor, 0.35, g);
    } else if (weatherKind < 2.5) {
      // Mild steel, cast iron: a light rust bloom.
      float g = max(blot * 0.7, spk * 0.9);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.26, 0.08, 0.02), g);
      roughnessFactor = mix(roughnessFactor, 0.9, max(g, w * 0.3));
      metalnessFactor = mix(metalnessFactor, 0.1, g);
    } else {
      // The rest: dull, uneven oxide.
      diffuseColor.rgb *= mix(1.0, 0.72, blot);
      roughnessFactor = mix(roughnessFactor, 0.7, max(blot * 0.8, w * 0.2));
    }
  }
`;

/** Weld method on 3D forms (s68: the original, or Wrapped). Saved with each
 *  form (finishOpts.weldMethod); missing = the original. 'seams' and 'bead'
 *  (s67 trials, removed) read as Wrapped. */
export function weldWrapped(m: unknown): boolean {
  return m === 'wrapped' || m === 'seams' || m === 'bead';
}

/** Session 41 (Guy): a library material on a form gets the same weld as a
 *  Simflate finish: it was welded, whatever it's wrapped in. Library metals
 *  and patinas show the dirty TIG weld when Welds is on; everything else
 *  (paint, wood, stone, plastic…) the bead's shape in its own colour, as
 *  under Simflate's powder coat. Welds off: as a Simflate finish with welds
 *  off. Call from the material's onBeforeCompile before its own changes to
 *  `#include <normal_fragment_maps>` (the weld goes in right after it). */
export function libWeld(sh: THREE.WebGLProgramParametersWithUniforms, u: TigUniforms) {
  withTig(sh, u);
  tigAfter(sh, '#include <normal_fragment_maps>');
}

/** The weld uniforms for a library material (cat: its library category). */
export function setLibWeld(u: TigUniforms, cat: string, welds: boolean) {
  u.tigOn.value = welds ? 1 : 0;
  u.tigMode.value = cat === 'metal' || cat === 'patina' ? 0 : 2;
  u.tigRev.value = { A: 0, B: 1, C: 2, D: 3 }[DEFAULT_FINISH_OPTS.weldRev] ?? 0;
  u.patId.value = 0;
  u.powTex.value = 0;
  u.candyOn.value = 0;
  u.weather.value = 0;
}

/** After the colour/roughness are known (and after the beetle colour). */
function tigAfter(sh: THREE.WebGLProgramParametersWithUniforms, anchor: string) {
  sh.fragmentShader = sh.fragmentShader
    .replace(anchor, `${anchor}
${patternFragment}
${weatherFragment}
${tigFragment}`)
    .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_IRIDESCENCE
  if (tigIri >= 0.0) {
    material.iridescence = tigIri;
    material.iridescenceIOR = 2.3;
    material.iridescenceThickness = tigNm;
  } else {
    material.iridescence *= tigKeep * patKeep;
  }
#endif
#ifdef USE_CLEARCOAT
  material.clearcoat *= tigCoat;
#endif
#ifdef USE_ANISOTROPY
  material.anisotropy *= tigAniso * patKeep;
#endif`)
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>
  reflectedLight.indirectDiffuse *= tigShade;
  reflectedLight.indirectSpecular *= tigShade;
  reflectedLight.directSpecular *= tigShade;`);
}

/** Settings for the finishes that have a pattern. */
export interface FinishOpts {
  /** Brushed: grain direction on the flat sheet, degrees (0 = along X). */
  brushAngle: number;
  /** Brushed: spacing of the brush lines, mm. */
  brushGrain: number;
  /** Heat tint: size of the colour pattern, mm. */
  heatSize: number;
  /** Heat tint: pattern position, 0–1 across one repeat. */
  heatX: number;
  heatY: number;
  /** Heat tint: 0 = pale straw only … 1 = right through bronze and purple to blue. */
  heatRange: number;
  /** PVD: size of the slight colour variation in the coating, mm. */
  pvdSize: number;
  /** PVD: variation position, 0–1 across one repeat. */
  pvdX: number;
  pvdY: number;
  /** PVD: how strong the variation is (0 = perfectly even colour). */
  pvdAmount: number;
  /** Iridescent: how far in from the edges the glancing colour reaches, 0–1. */
  iridescentShift: number;
  /** Colour coating over the finish (session 18), or bare stainless. */
  coat: Coat | null;
  /** Pressed pattern (purely visual), or a plain sheet. */
  pattern: PatternId | null;
  /** Pattern repeat, mm. */
  patternSize: number;
  /** Pattern depth, 0-1 (1 = raised by 12 % of the repeat). */
  patternDepth: number;
  /** Pattern angle on the flat sheet, degrees. */
  patternAngle: number;
  /** Raised parts polished back to bare steel (two-tone). */
  patternTops: boolean;
  /** Two-tone the other way round: hollows polished, colour on the tops. */
  patternInvert: boolean;
  /** Pressed in instead of raised (dots become dimples). */
  patternNegative: boolean;
  /** Two-tone line: the height (0-1 of the pattern's depth) where the
   *  colour meets the polished steel. */
  patternLevel: number;
  /** Powder coat: colour, gloss 0 (matt) - 1 (high gloss), texture, metallic. */
  powderColor: string;
  powderGloss: number;
  powderTexture: PowderTexture;
  powderMetallic: boolean;
  /** Candy: colour and how deep it goes (0 light tint - 1 deep). */
  candyColor: string;
  candyDepth: number;
  /** Weld style (session 32): 'A' as shipped (default), 'B' dark drifting
   *  oxide bead. More can be added; picked by long-pressing the Weld button. */
  weldRev: 'A' | 'B' | 'C' | 'D';
  /** How a 3D form's weld is drawn (s67, Guy: keep both, switch between
   *  them). 'seams' (default): corners and ends measured exactly per pixel
   *  and the bead rolled over between the two panels; 'shading': the
   *  method before, the bead painted from the mesh's distances alone;
   *  'bead': a real rounded bead in the smooth mesh (as 2D pieces have),
   *  corners measured as 'seams', no shading roll.
   *  2D pieces are the same either way. */
  weldMethod?: 'shading' | 'wrapped' | 'seams' | 'bead';
  /** Weathering 0 (new) – 1 (slightly aged), Scenes. Missing = 0. */
  weather?: number;
  /** The metal under the finish (session 39, Guy: pick the metal, then the
   *  finish, not a preset per metal). Missing = stainless, as before. */
  metal?: MetalId;
}

/** Metals the finishes can be made in. Colours from measured reflectance
 *  (F0, sRGB); stainless keeps each finish's own tone as before. */
export const METALS: readonly { id: string; name: string; color: string; finishes?: readonly string[] }[] = [
  { id: 'stainless', name: 'Stainless', color: '' },
  { id: 'aluminium', name: 'Aluminium', color: '#e8eaec' },
  { id: 'brass', name: 'Brass', color: '#e8c37a' },
  { id: 'bronze', name: 'Bronze', color: '#cf9a62' },
  { id: 'copper', name: 'Copper', color: '#f2a07a' },
  { id: 'gold', name: 'Gold', color: '#ffc864' },
  { id: 'rose-gold', name: 'Rose gold', color: '#f3b49c' },
  { id: 'silver', name: 'Silver', color: '#fbf8f2' },
  { id: 'nickel', name: 'Nickel', color: '#ddd4c4' },
  { id: 'chrome', name: 'Chrome', color: '#eef0f2' },
  { id: 'black-chrome', name: 'Black chrome', color: '#4a4c50', finishes: ['polished', 'mirror', 'bead'] },
  { id: 'platinum', name: 'Platinum', color: '#d6d1c8' },
  { id: 'palladium', name: 'Palladium', color: '#d0cbc3' },
  { id: 'cobalt-chrome', name: 'Cobalt chrome', color: '#c9cbcf' },
  { id: 'titanium', name: 'Titanium', color: '#c4bdb3' },
  { id: 'zinc', name: 'Zinc', color: '#d3d8dd', finishes: ['polished', 'brushed', 'bead'] },
  // Hot-dip galvanising is left as dipped: spangled crystals (see spangleMap),
  // bright when new (Polished), dull when weathered (Bead-blast).
  { id: 'galvanised', name: 'Galvanised', color: '#c9ced2', finishes: ['polished', 'bead'] },
  { id: 'tungsten', name: 'Tungsten', color: '#a9a7a2', finishes: ['polished', 'brushed', 'bead'] },
  { id: 'mild-steel', name: 'Mild steel', color: '#a3a7ab', finishes: ['polished', 'brushed', 'bead'] },
  // Hot-rolled mild steel as it comes from the mill: dark blue-grey mill scale, slightly glossy (Guy).
  { id: 'mill-scale', name: 'Mill scale', color: '#4b4f55', finishes: ['bead'] },
  { id: 'gunmetal', name: 'Gunmetal', color: '#55585e' },
  // Lead is too soft to hold a polish; cast iron is as cast (blasted) or machined (brushed).
  { id: 'lead', name: 'Lead', color: '#8e9297', finishes: ['brushed', 'bead'] },
  { id: 'cast-iron', name: 'Cast iron', color: '#6f6f70', finishes: ['brushed', 'bead'] },
];
export type MetalId = string;
/** Whether a metal is made in a finish (missing list = all of them). */
export const metalHasFinish = (id: string | undefined, look: string) => {
  const f = METALS.find((m) => m.id === (id ?? 'stainless'))?.finishes;
  return !f || f.includes(look);
};
/** The finish a metal shows when it isn't made in `look`: its first one. */
export const metalFinish = (id: string | undefined, look: Look): Look => (metalHasFinish(id, look) ? look : (METALS.find((m) => m.id === id)!.finishes![0] as Look));
export const metalName = (id: MetalId | undefined) => METALS.find((m) => m.id === (id ?? 'stainless'))?.name ?? 'Stainless';

/** Colour coatings that go over any finish. */
export type Coat = 'pvd' | 'iridescent' | 'heat' | 'powder' | 'candy';
export type PowderTexture = 'smooth' | 'fine' | 'hammer';

export const DEFAULT_FINISH_OPTS: FinishOpts = {
  brushAngle: 0,
  brushGrain: 0.3,
  heatSize: 250,
  heatX: 0,
  heatY: 0,
  heatRange: 0.75,
  pvdSize: 250,
  pvdX: 0,
  pvdY: 0,
  pvdAmount: 0.8, // s52 Guy: a little under full (was 1; the slider still goes to 100)
  iridescentShift: 9 / 14,
  coat: null,
  pattern: null,
  patternSize: 9,
  patternDepth: 0.5,
  patternAngle: 0,
  patternTops: false,
  patternInvert: false,
  patternNegative: false,
  patternLevel: 0.2,
  powderColor: '#383e42',
  powderGloss: 0.5,
  powderTexture: 'smooth',
  powderMetallic: false,
  candyColor: '#b3121f',
  candyDepth: 0.5,
  // s77 (Guy): welds turned on show Rev B, Wrapped on 3D forms.
  weldRev: 'B',
  weldMethod: 'wrapped',
};

/** Rows in the brushed-grain texture: one row per brush line. */
const GRAIN_ROWS = 512;

/** Brush lines: every row its own shade, streaks of varying length. */
function brushGrainMap(): THREE.Texture {
  const n = GRAIN_ROWS;
  const data = new Uint8Array(n * n * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rows = Array.from({ length: n }, () => rnd());
  // Each row fades in and out along its length (streaks don't run forever).
  const phase = Array.from({ length: n }, () => rnd() * Math.PI * 2);
  const freq = Array.from({ length: n }, () => 1 + Math.floor(rnd() * 4));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const along = 0.5 + 0.5 * Math.sin((x / n) * Math.PI * 2 * freq[y] + phase[y]);
      // Low contrast: real brushing changes the surface only slightly from line
      // to line; strong contrast read as deep scratches and harsh streaks.
      const v = 0.88 + 0.12 * (0.65 * rows[y] + 0.35 * along * rows[(y + 1) % n]);
      const o = (y * n + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = Math.round(255 * v);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.center.set(0.5, 0.5);
  tex.needsUpdate = true;
  return tex;
}

export interface ViewerMaterials {
  tig: TigUniforms;
  grain: THREE.Texture;
  metal: THREE.MeshPhysicalMaterial;
  /** Two-tone beetle shimmer: one colour face-on, the other at glancing angles. */
  beetle: THREE.MeshPhysicalMaterial;
  beetleFace: { value: THREE.Color };
  beetleEdge: { value: THREE.Color };
  beetleShift: { value: number };
  clay: THREE.MeshStandardMaterial;
  overlay: THREE.ShaderMaterial;
  /** Drawn over the surface for the Mesh look. */
  wire: THREE.MeshBasicMaterial;
}

/** Smooth swirling noise (0–1) used as the coating-thickness map for the
 *  iridescent and heat-tint looks, so colours vary across the surface. */
export function filmThicknessMap(): THREE.Texture {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  const waves = Array.from({ length: 5 }, (_, i) => {
    // Whole-number wave counts so the pattern tiles without a seam.
    const a = i * 2.39996 + 0.7;
    const k = 1.2 + i * 0.6;
    const kx = Math.round(Math.cos(a) * k) || 1;
    const ky = Math.round(Math.sin(a) * k) || 1;
    return { kx, ky, ph: i * 1.7, amp: 1 / (1 + i * 0.6) };
  });
  const norm = waves.reduce((t, w) => t + w.amp, 0);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = (x / n) * Math.PI * 2;
      const v = (y / n) * Math.PI * 2;
      let f = 0;
      for (const w of waves) f += w.amp * Math.sin(w.kx * u + w.ky * v + w.ph + Math.sin(v + w.ph) * 0.5);
      const t = Math.round(255 * (0.5 + (0.5 * f) / norm));
      const o = (y * n + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = t;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Hot-dip galvanising's spangle (session 39, Guy: crystals within
 *  crystals, no stripes): zinc grains about 20 mm across, each split into
 *  finer crystals a few mm across, every one a slightly different roughness,
 *  so they flash differently as the light moves. Two jittered-grid Voronoi
 *  layers, tileable; one texture, repeated by the piece's size (its UVs span
 *  `spanMm`). */
let spangle: THREE.DataTexture | null = null;
const SPANGLE_MM = 200;
function spangleMap(spanMm: number): THREE.Texture {
  if (!spangle) {
    const n = 1024;
    const hash = (x: number, y: number, k: number) => {
      const h = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
      return h - Math.floor(h);
    };
    // Nearest jittered point on a g x g grid (wrapping): its cell's id.
    const nearest = (u: number, v: number, g: number, k: number): [number, number] => {
      const gx = Math.floor(u * g);
      const gy = Math.floor(v * g);
      let best = 9;
      let id: [number, number] = [0, 0];
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = (((gx + i) % g) + g) % g;
          const cy = (((gy + j) % g) + g) % g;
          const px = (gx + i + 0.1 + 0.8 * hash(cx, cy, k)) / g;
          const py = (gy + j + 0.1 + 0.8 * hash(cx, cy, k + 1)) / g;
          const d = (u - px) ** 2 + (v - py) ** 2;
          if (d < best) {
            best = d;
            id = [cx, cy];
          }
        }
      return id;
    };
    const data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x + 0.5) / n;
        const v = (y + 0.5) / n;
        const [bx, by] = nearest(u, v, 10, 1);
        const [sx, sy] = nearest(u, v, 44, 7);
        const grain = 0.4 + 0.6 * hash(bx, by, 3);
        const sub = (hash(sx, sy, 9) - 0.5) * 0.22;
        const t = Math.round(255 * Math.min(1, Math.max(0.2, grain + sub)));
        const o = (y * n + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = t;
        data[o + 3] = 255;
      }
    spangle = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    spangle.wrapS = spangle.wrapT = THREE.RepeatWrapping;
    spangle.magFilter = THREE.LinearFilter;
    spangle.minFilter = THREE.LinearMipmapLinearFilter;
    spangle.generateMipmaps = true;
    spangle.anisotropy = 8;
    spangle.needsUpdate = true;
  }
  // A copy per piece size (sharing the image): one shared repeat was reset
  // by whichever piece or palette ball was dressed last.
  const key = Math.round(spanMm);
  let t = spangleBySize.get(key);
  if (!t) {
    t = spangle.clone();
    const rep = spanMm / SPANGLE_MM;
    t.repeat.set(rep, rep);
    t.needsUpdate = true;
    spangleBySize.set(key, t);
  }
  return t;
}
const spangleBySize = new Map<number, THREE.Texture>();

/** How a metal weathers (weatherFragment): 0 copper alloys, 1 stainless
 *  (and the bright steels), 2 rusting irons, 3 the rest. */
export function weatherKindOf(metal: string | undefined): number {
  const m = metal ?? 'stainless';
  if (['copper', 'bronze', 'brass', 'rose-gold', 'gunmetal'].includes(m)) return 0;
  if (['mild-steel', 'cast-iron', 'mill-scale'].includes(m)) return 2;
  if (['stainless', 'nickel', 'chrome', 'black-chrome', 'cobalt-chrome', 'silver'].includes(m)) return 1;
  return 3;
}

export function createMaterials(): ViewerMaterials {
  const metal = new THREE.MeshPhysicalMaterial({
    color: 0xd9dce1,
    metalness: 1,
    roughness: 0.14,
    clearcoat: 0.2,
    clearcoatRoughness: 0.1,
    side: THREE.DoubleSide,
  });
  metal.iridescenceThicknessMap = filmThicknessMap();
  const grain = brushGrainMap();
  const tig: TigUniforms = {
    tigOn: { value: 0 },
    tigMode: { value: 0 },
    tigRev: { value: 0 },
    tigMethod: { value: 0 },
    tigThick: { value: 0 },
    tigScale: { value: 1 },
    tigFillet: { value: 1.5 },
    patId: { value: 0 },
    patSize: { value: 5 },
    patDepth: { value: 0 },
    patAngle: { value: 0 },
    patTops: { value: 0 },
    patNeg: { value: 0 },
    patLevel: { value: 0.2 },
    powTex: { value: 0 },
    candyOn: { value: 0 },
    candyColor: { value: new THREE.Color('#b3121f') },
    candyDepth: { value: 1 },
    patSpan: { value: new THREE.Vector2(300, 300) },
    weather: { value: 0 },
    weatherKind: { value: 1 },
  };
  metal.onBeforeCompile = (sh) => {
    withTig(sh, tig);
    tigAfter(sh, '#include <normal_fragment_maps>');
  };
  metal.customProgramCacheKey = () => 'metal-tig';
  const beetleFace = { value: new THREE.Color('#2fd27a') };
  const beetleEdge = { value: new THREE.Color('#2350e0') };
  const beetleShift = { value: DEFAULT_FINISH_OPTS.iridescentShift };
  const beetle = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 1,
    roughness: 0.08,
    clearcoat: 0.25,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  });
  beetle.onBeforeCompile = (sh) => {
    sh.uniforms.beetleFace = beetleFace;
    sh.uniforms.beetleEdge = beetleEdge;
    sh.uniforms.beetleShift = beetleShift;
    sh.fragmentShader =
      'uniform vec3 beetleFace;\nuniform vec3 beetleEdge;\nuniform float beetleShift;\n' +
      sh.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Colour shifts with the angle you see the surface at, like a
          // beetle's shell: face-on one colour, rolling over to the other.
          float ndv = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
          // The change-over's middle moves with the Colour shift slider. Looking
          // straight on always shows the face-on colour.
          float mid = 0.2 + 0.7 * beetleShift;
          float k = smoothstep(mid - 0.3, min(mid + 0.3, 1.0), ndv);
          diffuseColor.rgb = mix(beetleEdge, beetleFace, k);
        }
        // tig-anchor`,
      );
    withTig(sh, tig);
    tigAfter(sh, '// tig-anchor');
  };
  beetle.customProgramCacheKey = () => 'beetle';
  const clay = new THREE.MeshStandardMaterial({ color: 0xb9bcc2, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  const overlay = new THREE.ShaderMaterial({
    vertexShader: overlayVertex,
    fragmentShader: overlayFragment,
    uniforms: {
      mode: { value: 0 },
      stripes: { value: 14 },
      zRange: { value: new THREE.Vector2(-1, 1) },
      creaseMin: { value: 0 },
      creaseMax: { value: 0.6 },
    },
    side: THREE.DoubleSide,
  });
  const wire = new THREE.MeshBasicMaterial({ color: 0xa6fff0, wireframe: true, transparent: true, opacity: 0.7, depthWrite: false });
  return { tig, grain, metal, beetle, beetleFace, beetleEdge, beetleShift, clay, overlay, wire };
}

export type Look =
  | 'polished'
  | 'mirror'
  | 'brushed'
  | 'bead'
  | 'zebra'
  | 'height'
  | 'crease'
  | 'contact'
  | 'split'
  | 'bulge'
  | 'mesh';

export interface LookInfo {
  value: Look;
  label: string;
  group: 'finish' | 'analysis';
  title: string;
  /** CSS background for the palette swatch. */
  swatch: string;
}

const chrome = (a: string, b: string, c: string) => `radial-gradient(circle at 32% 28%, #fff 0%, ${a} 22%, ${b} 55%, ${c} 100%)`;

export const LOOKS: LookInfo[] = [
  { value: 'polished', label: 'Polished', group: 'finish', title: 'Polished stainless', swatch: chrome('#dfe3e8', '#8d949d', '#2b3036') },
  { value: 'mirror', label: 'Mirror', group: 'finish', title: 'Mirror-polished stainless', swatch: chrome('#f2f4f7', '#6d747d', '#15181c') },
  { value: 'brushed', label: 'Brushed', group: 'finish', title: 'Brushed (satin) stainless', swatch: 'repeating-linear-gradient(100deg, #c9cdd3 0 2px, #aab0b8 2px 4px), #bbb' },
  { value: 'bead', label: 'Bead-blast', group: 'finish', title: 'Bead-blasted (matte) stainless', swatch: 'radial-gradient(circle at 35% 30%, #d7dadf, #9097a0 70%, #5d636b)' },
  { value: 'zebra', label: 'Zebra', group: 'analysis', title: 'Reflected stripes: kinks in stripes are kinks in the form', swatch: 'repeating-linear-gradient(45deg, #f2f2f2 0 4px, #111 4px 8px)' },
  { value: 'height', label: 'Height', group: 'analysis', title: 'Colour by height from the seam: dark at the weld, white at the top of each side', swatch: 'linear-gradient(180deg, #fbe7b0, #1f9eb2 55%, #1a2a6b)' },
  { value: 'bulge', label: 'Bulge', group: 'analysis', title: 'Solids: how far each panel has moved from where it was drawn, out (orange) or in (blue)', swatch: 'linear-gradient(90deg, #4aa3ff, #3a414a 50%, #ff9d3c)' },
  { value: 'crease', label: 'Creases', group: 'analysis', title: 'Where the metal has permanently folded', swatch: 'radial-gradient(circle, #ff7340 0 30%, #3a3d42 70%)' },
  {
    value: 'split',
    label: 'Split risk',
    group: 'analysis',
    title: 'Green to yellow: how hard the metal is stretched. Red: past what it is likely to take (welds sooner). A guide: tests on real pieces would make it more accurate',
    swatch: 'radial-gradient(circle at 60% 40%, #ee2b1f 0 18%, #f7d63d 38%, #2a8c4d 80%)',
  },
  { value: 'contact', label: 'Contact', group: 'analysis', title: 'Where the sheet touches the plates', swatch: 'radial-gradient(circle, #f9b85c 0 40%, #3a3d42 75%)' },
  { value: 'mesh', label: 'Mesh', group: 'analysis', title: 'Show the triangle mesh', swatch: 'repeating-linear-gradient(60deg, transparent 0 5px, #8ee6d2 5px 6px), repeating-linear-gradient(-60deg, transparent 0 5px, #8ee6d2 5px 6px), #2a2e33' },
];

/** The colour squares. */
export const COATS: { value: Coat; label: string; title: string }[] = [
  { value: 'pvd', label: 'PVD', title: 'PVD colour coating over the finish, pick any colour' },
  { value: 'iridescent', label: 'Iridescent', title: 'Two-tone beetle shimmer over the finish, colour shifts with the viewing angle' },
  { value: 'heat', label: 'Heat tint', title: 'Heat-tinted (straw → blue) over the finish' },
  { value: 'powder', label: 'Powder', title: 'Powder coat: opaque paint over everything, welds included; RAL colours, gloss, texture' },
  { value: 'candy', label: 'Candy', title: 'Candy: coloured glass over the polished metal: deeper colour at the edges, the finish shows through' },
];

const OLD_COATED = ['pvd', 'iridescent', 'heat'];

/** A saved look that still exists, else Polished (Clay was dropped in
 *  session 18; PVD / Iridescent / Heat tint became coats over Polished). */
export const knownLook = (l: unknown): Look => (LOOKS.some((x) => x.value === l) ? (l as Look) : 'polished');

/** A saved look + finish settings as they are now: older saves had PVD,
 *  Iridescent and Heat tint as finishes of their own (polished underneath). */
export function migrateFinish(look: unknown, opts: Partial<FinishOpts> | undefined): { look: Look; opts: FinishOpts } {
  const o = { ...DEFAULT_FINISH_OPTS, ...(opts ?? {}) };
  // Saved before s77's weld standard (Rev B, Wrapped): the Rev A and original method they had.
  if (opts && opts.weldRev === undefined) o.weldRev = 'A';
  if (opts && opts.weldMethod === undefined) o.weldMethod = 'shading';
  if (typeof look === 'string' && OLD_COATED.includes(look)) return { look: 'polished', opts: { ...o, coat: look as Coat } };
  return { look: knownLook(look), opts: o };
}

export const BEETLE_PRESETS: { name: string; face: string; edge: string }[] = [
  { name: 'Green / blue', face: '#2fd27a', edge: '#2350e0' },
  { name: 'Gold / green', face: '#e3c25a', edge: '#1f9a5a' },
  { name: 'Violet / teal', face: '#8a5cf0', edge: '#1fb5b0' },
  { name: 'Copper / magenta', face: '#e08a4a', edge: '#b02a8a' },
];

/** The stock PVD colours (any other colour from the picker). */
export const PVD_PRESETS: { name: string; color: string }[] = [
  { name: 'Gold', color: '#e7c27a' },
  { name: 'Rose gold', color: '#e8b6a0' },
  { name: 'Champagne', color: '#e3d5bd' },
  { name: 'Bronze', color: '#9c7b62' },
  { name: 'Black', color: '#2a2b2e' },
  { name: 'Graphite', color: '#5a5d63' },
];

/** Common RAL powder-coat colours. */
export const POWDER_PRESETS: { name: string; color: string }[] = [
  { name: '9005 Black', color: '#0e0e10' },
  { name: '9010 White', color: '#f1ece1' },
  { name: '7016 Anthracite', color: '#383e42' },
  { name: '9006 Aluminium', color: '#a1a1a0' },
  { name: '7035 Light grey', color: '#cbd0cc' },
  { name: '3020 Red', color: '#c1121c' },
  { name: '5002 Blue', color: '#20214f' },
  { name: '6005 Green', color: '#0f4336' },
  { name: '1023 Yellow', color: '#f0ca00' },
];

export const CANDY_PRESETS: { name: string; color: string }[] = [
  { name: 'Red', color: '#b3121f' },
  { name: 'Blue', color: '#1747c9' },
  { name: 'Green', color: '#12a040' },
  { name: 'Amber', color: '#e08a10' },
  { name: 'Purple', color: '#7a1fb5' },
  { name: 'Teal', color: '#0f9fa0' },
];

/** Configure the materials for a look; returns the surface material and whether to draw the wireframe. */
export interface LookColors {
  pvd: string;
  beetleFace: string;
  beetleEdge: string;
}

/** The stainless finishes (any of them can take a coat and a pattern). */
export const FINISH_LOOKS: Look[] = ['polished', 'mirror', 'brushed', 'bead'];

/** Each finish's surface: colour, roughness, brushed streak, clear-coat. */
export const FINISH_SURFACE: Record<string, { color: number; rough: number; aniso: number; coat: number }> = {
  polished: { color: 0xd9dce1, rough: 0.14, aniso: 0, coat: 0.2 },
  mirror: { color: 0xe8eaee, rough: 0.03, aniso: 0, coat: 0.6 },
  // Anisotropy kept moderate: at 0.85 the streaked highlight magnified tiny
  // twists in the grain direction across the stretched sheet into dimples.
  brushed: { color: 0xd2d5da, rough: 0.36, aniso: 0.35, coat: 0 },
  bead: { color: 0xc7cacf, rough: 0.55, aniso: 0, coat: 0 },
};

export function applyLook(
  m: ViewerMaterials,
  look: Look,
  colors: LookColors,
  showWelds = false,
  opts: FinishOpts = DEFAULT_FINISH_OPTS,
  /** The flat piece's longer side, mm (UVs run 0–1 across it). */
  spanMm = 300,
): { material: THREE.Material; wire: boolean } {
  // Brushed grain: lines `brushGrain` mm apart, at `brushAngle` on the flat
  // sheet (the sheet is brushed before it is welded and inflated). The
  // highlight streaks across the grain.
  const angle = (opts.brushAngle * Math.PI) / 180;
  const rep = spanMm / (GRAIN_ROWS * Math.max(opts.brushGrain, 0.01));
  m.grain.repeat.set(rep, rep);
  m.grain.rotation = angle;
  const brushed = look === 'brushed';
  // No bump map: the brush lines are far finer than a pixel, and bumping
  // them turned into fake dimples across the surface. The grain shows through
  // roughness and the anisotropic streak instead, like the real thing.
  m.metal.bumpMap = null;
  // Coating-thickness pattern (heat tint, or the slight variation in a PVD
  // coat): size and position, each coat with its own settings.
  const coat = FINISH_LOOKS.includes(look) ? opts.coat : null;
  const film = m.metal.iridescenceThicknessMap!;
  const pvd = coat === 'pvd';
  const hrep = spanMm / Math.max(pvd ? opts.pvdSize : opts.heatSize, 1);
  film.repeat.set(hrep, hrep);
  film.offset.set(pvd ? opts.pvdX : opts.heatX, pvd ? opts.pvdY : opts.heatY);
  m.tig.tigOn.value = showWelds && FINISH_LOOKS.includes(look) ? 1 : 0;
  // Weld: bare as welded; a bare seam through a coating made before
  // welding (PVD, heat tint, iridescent); or painted over (powder, candy).
  const painted = coat === 'powder' || coat === 'candy';
  m.tig.tigMode.value = painted ? 2 : coat ? 1 : 0;
  m.tig.tigRev.value = { A: 0, B: 1, C: 2, D: 3 }[opts.weldRev] ?? 0;
  // Weld method: what the finish says (the Inflate view; Scenes set each
  // form's own after this, lookMaterial in Viewport3D).
  m.tig.tigMethod.value = weldWrapped(opts.weldMethod) ? 3 : 0;
  // Pressed pattern, on any finish.
  m.tig.patId.value = FINISH_LOOKS.includes(look) ? patternIndex(opts.pattern) : 0;
  m.tig.patSize.value = opts.patternSize;
  // A thick powder coat fills fine patterns; deep ones still show.
  const fill = coat === 'powder' ? Math.min(1, Math.max(0.15, (opts.patternSize - 0.8) / 6)) : 1;
  m.tig.patDepth.value = patternDepthMm(opts.patternSize, opts.patternDepth) * fill;
  m.tig.patAngle.value = (opts.patternAngle * Math.PI) / 180;
  // Polished tops: only where the colour is on the metal itself.
  m.tig.patTops.value = opts.patternTops && !painted ? (opts.patternInvert ? 2 : 1) : 0;
  m.tig.powTex.value = coat === 'powder' ? { smooth: 0, fine: 1, hammer: 2 }[opts.powderTexture] : 0;
  m.tig.candyOn.value = coat === 'candy' ? 1 : 0;
  m.tig.candyColor.value.set(opts.candyColor);
  m.tig.candyDepth.value = 0.4 + 1.6 * opts.candyDepth;
  m.tig.patNeg.value = opts.patternNegative ? 1 : 0;
  m.tig.patLevel.value = opts.patternLevel;
  m.tig.weather.value = FINISH_LOOKS.includes(look) ? (opts.weather ?? 0) : 0;
  m.tig.weatherKind.value = weatherKindOf(opts.metal);
  m.tig.patSpan.value.set(spanMm, spanMm);
  const surface = FINISH_SURFACE[look];
  if (surface) {
    // The finish sets the surface; the coat (if any) its colour.
    const target = coat === 'iridescent' ? m.beetle : m.metal;
    target.roughness = surface.rough;
    // Galvanised: the zinc's spangle, crystals each catching the light differently.
    const spangle = opts.metal === 'galvanised' && !coat && !brushed;
    target.roughnessMap = brushed ? m.grain : spangle ? spangleMap(spanMm) : null;
    if (spangle) target.roughness = look === 'bead' ? 0.85 : 0.5;
    target.anisotropy = surface.aniso;
    target.anisotropyRotation = angle + Math.PI / 2;
    target.clearcoat = coat === 'pvd' ? Math.max(surface.coat, 0.4 * (1 - surface.rough)) : surface.coat;
    target.clearcoatRoughness = 0.1;
    m.metal.metalness = 1;
    target.needsUpdate = true;
    if (coat === 'powder') {
      // Paint: hides the finish (no grain, no polish of its own).
      const fine = opts.powderTexture === 'fine' ? 0.12 : 0;
      m.metal.color.set(opts.powderColor);
      m.metal.metalness = opts.powderMetallic || opts.powderTexture === 'hammer' ? 0.6 : 0;
      m.metal.roughness = Math.min(1, 0.08 + 0.62 * (1 - opts.powderGloss) + fine);
      m.metal.roughnessMap = null;
      m.metal.anisotropy = 0;
      m.metal.clearcoat = opts.powderGloss * opts.powderGloss * 0.8;
      m.metal.clearcoatRoughness = 0.06;
      m.metal.iridescence = 0;
      return { material: m.metal, wire: false };
    }
    if (coat === 'candy') {
      // The finish underneath, behind a glossy coloured coat.
      m.metal.color.set(surface.color);
      m.metal.clearcoat = 1;
      m.metal.clearcoatRoughness = 0.03;
      m.metal.iridescence = 0;
      return { material: m.metal, wire: false };
    }
    if (coat === 'iridescent') {
      m.beetleFace.value.set(colors.beetleFace);
      m.beetleEdge.value.set(colors.beetleEdge);
      m.beetleShift.value = opts.iridescentShift;
      return { material: m.beetle, wire: false };
    }
    const metal = METALS.find((x) => x.id === opts.metal);
    m.metal.color.set(coat === 'pvd' ? colors.pvd : coat === 'heat' ? 0xc4b08c : metal?.color ? metal.color : surface.color);
    if (coat === 'pvd') {
      // A thin film over the colour gives the coating its slight variation.
      m.metal.iridescence = opts.pvdAmount;
      m.metal.iridescenceIOR = 1.3;
      m.metal.iridescenceThicknessRange = [100, 400];
    } else if (coat === 'heat') {
      // Oxide film ~20-130 nm (IOR ~ 2.3): straw, bronze, purple, blue.
      m.metal.iridescence = 1;
      m.metal.iridescenceIOR = 2.3;
      m.metal.iridescenceThicknessRange = [25, 45 + 110 * opts.heatRange];
    } else {
      // Bare finishes switch the film on only so the weld's oxide film can be
      // drawn; away from the weld the shader sets it back to nothing.
      m.metal.iridescence = m.tig.tigOn.value > 0.5 ? 1 : 0;
      m.metal.iridescenceIOR = 1.3;
      m.metal.iridescenceThicknessRange = [100, 400];
    }
    return { material: m.metal, wire: false };
  }
  switch (look) {
    case 'mesh':
      m.clay.color.set(0x24272c);
      return { material: m.clay, wire: true };
    default:
      m.clay.color.set(0xb9bcc2);
      m.overlay.uniforms.mode.value = { zebra: 0, height: 1, crease: 2, contact: 3, split: 4, bulge: 5 }[look as 'zebra'];
      return { material: m.overlay, wire: false };
  }
}
