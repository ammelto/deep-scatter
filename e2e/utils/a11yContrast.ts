import type { DecodedImage } from "./screenshotPixels";

/**
 * WCAG 2.x contrast, applied to the *rendered map* rather than the DOM.
 *
 * The streets, labels, and points of interest a visitor reads — and the strewn-field
 * heatmap laid over them — are all WebGL canvas pixels, invisible to DOM accessibility
 * tools like axe. So to check that the heatmap overlay doesn't crush the basemap's
 * legibility in the field (heatmap) view, we apply the WCAG contrast *standard* directly
 * to the canvas: linearise sRGB, compute relative luminance, and take the contrast ratio
 * between the scene's dark and light extremes. The field view rides the *light* high-contrast
 * basemap (light base, dark streets/labels, a translucent warm overlay), so a readable map
 * keeps a healthy ratio; an overlay cranked too opaque flattens the scene toward a single
 * colour and the ratio collapses toward 1:1.
 */

/** Linearise one 0–255 sRGB channel to the 0–1 light-linear value WCAG luminance uses. */
function srgbToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of an sRGB pixel (0 = black, 1 = white). */
export function relativeLuminance(red: number, green: number, blue: number): number {
  return 0.2126 * srgbToLinear(red) + 0.7152 * srgbToLinear(green) + 0.0722 * srgbToLinear(blue);
}

/** WCAG contrast ratio between two relative luminances (1:1 … 21:1). */
export function contrastRatio(l1: number, l2: number): number {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export type MapLegibility = {
  /** WCAG contrast ratio between the region's near-darkest (p5) and near-lightest (p95). */
  contrastRatio: number;
  /** Fraction of sampled pixels that stay light — the light basemap showing through the overlay. */
  lightFraction: number;
  /** How many pixels were sampled (sanity: a non-trivial region was measured). */
  sampled: number;
};

// Sample a central crop so the fixed side panels (control drawer, properties) never enter
// the measurement — just the map + overlay the camera is looking down on.
const REGION = { x0: 0.32, y0: 0.25, x1: 0.68, y1: 0.75 };
const SAMPLE_STRIDE = 4; // every Nth pixel along each axis — plenty for a luminance profile
// At/above this relative luminance a pixel reads as "light map base showing through" (vs the
// darker streets/labels and the warm overlay). Tune against a real-stack capture.
const LIGHT_LUMINANCE = 0.4;

/**
 * Measure how legible the map is under whatever is drawn over it, from a canvas
 * screenshot. Samples a central crop (panel-free), profiles WCAG relative luminance, and
 * reports the dark↔light contrast ratio plus the fraction of light (base-map) pixels.
 */
export function mapLegibility(image: DecodedImage): MapLegibility {
  const left = Math.floor(image.width * REGION.x0);
  const right = Math.floor(image.width * REGION.x1);
  const top = Math.floor(image.height * REGION.y0);
  const bottom = Math.floor(image.height * REGION.y1);

  const lums: number[] = [];
  let light = 0;
  for (let row = top; row < bottom; row += SAMPLE_STRIDE) {
    for (let col = left; col < right; col += SAMPLE_STRIDE) {
      const offset = (row * image.width + col) * 4;
      const lum = relativeLuminance(
        image.data[offset] ?? 0,
        image.data[offset + 1] ?? 0,
        image.data[offset + 2] ?? 0,
      );
      lums.push(lum);
      if (lum >= LIGHT_LUMINANCE) light += 1;
    }
  }
  if (lums.length === 0) return { contrastRatio: 1, lightFraction: 0, sampled: 0 };

  lums.sort((lo, hi) => lo - hi);
  const p5 = lums[Math.floor(lums.length * 0.05)] ?? lums[0];
  const p95 = lums[Math.floor(lums.length * 0.95)] ?? lums[lums.length - 1];
  return {
    contrastRatio: contrastRatio(p95 ?? 0, p5 ?? 0),
    lightFraction: light / lums.length,
    sampled: lums.length,
  };
}
