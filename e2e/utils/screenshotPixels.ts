import { PNG } from "pngjs";

/**
 * Pixel analysis for canvas-screenshot assertions. The globe is a WebGL surface
 * Playwright can't see through with selectors, so journeys that need to know
 * *where something rendered* screenshot the live `<canvas>` and reason about the
 * pixels here. Kept pure (Buffer in, coordinates out) so it's unit-reasonable and
 * the driver owns all the page interaction.
 *
 * Landing markers ("site indicators") render as a white dot ringed by a stark
 * black border (see LandingPoints.makeCircleTexture). Two needs:
 *   - `findMarkers` locates discs so the driver can aim the cursor at a real,
 *     pickable site (e.g. to click and fly in).
 *   - `findOffMarkerProbe` locates a disc *and* a nearby point in clear space just
 *     off it — so the driver can test whether hovering away from the visible marker
 *     still selects the site (the zoom-in pick/visual desync this journey recreates).
 *
 * Coordinates here are decoded image pixels; the driver scales them into page CSS
 * pixels with the canvas bounding box.
 */

export type Point = { x: number; y: number };

export type DecodedImage = { width: number; height: number; data: Buffer };

export type PixelRect = { left: number; top: number; right: number; bottom: number };

export type Box = { x: number; y: number; width: number; height: number };

/**
 * The exclusion rect (in decoded-pixel space) covering the overlay panel's footprint on
 * the canvas. The `<canvas>` is opaque to selectors, so markers are detected in pixels —
 * but the panel is a DOM element, so its footprint is *measured* (`panelBox`, from
 * `boundingBox()`) rather than hardcoded, and stays correct if the panel is resized or
 * restyled. Both boxes are CSS px in page coordinates; `scale{X,Y}` map CSS px → the
 * decoded pixels of the canvas screenshot. The panel overlays the canvas's top-left.
 */
export function panelExclusionRect(
  panelBox: Box,
  canvasBox: Box,
  scaleX: number,
  scaleY: number,
): PixelRect {
  const left = Math.max(0, panelBox.x - canvasBox.x);
  const top = Math.max(0, panelBox.y - canvasBox.y);
  return {
    left: left * scaleX,
    top: top * scaleY,
    right: Math.min(canvasBox.width, left + panelBox.width) * scaleX,
    bottom: Math.min(canvasBox.height, top + panelBox.height) * scaleY,
  };
}

type Cluster = {
  centroid: Point;
  area: number;
  radius: number; // distance centroid → farthest member pixel (visible disc radius)
};

/** Decode a PNG screenshot buffer into raw 8-bit RGBA pixels. */
export function decodePng(buffer: Buffer): DecodedImage {
  const png = PNG.sync.read(buffer);
  return { width: png.width, height: png.height, data: png.data };
}

/** Read one 0–255 channel, treating an out-of-range index as 0. */
function channel(data: Buffer, offset: number): number {
  return data[offset] ?? 0;
}

// Sample every Nth pixel; a per-pixel channel-sum delta above this counts as
// changed. Used to tell whether the canvas is still moving / how much it changed.
const CHANGE_SAMPLE_STRIDE = 37;
const CHANGE_PIXEL_DELTA = 24;

/**
 * Fraction of sampled pixels that differ between two same-size frames. The driver
 * uses it both to detect when the camera fly-in has settled (≈0) and to confirm a
 * fly-in happened at all (a large fraction of the frame changed).
 */
export function changedFraction(before: DecodedImage, after: DecodedImage): number {
  if (before.width !== after.width || before.height !== after.height) return 1;
  let sampled = 0;
  let changed = 0;
  for (let pixel = 0; pixel < before.width * before.height; pixel += CHANGE_SAMPLE_STRIDE) {
    const offset = pixel * 4;
    sampled += 1;
    const delta =
      Math.abs(channel(before.data, offset) - channel(after.data, offset)) +
      Math.abs(channel(before.data, offset + 1) - channel(after.data, offset + 1)) +
      Math.abs(channel(before.data, offset + 2) - channel(after.data, offset + 2));
    if (delta > CHANGE_PIXEL_DELTA) changed += 1;
  }
  return sampled > 0 ? changed / sampled : 0;
}

// The scene clears to near-black space (#05060f, channel-sum 26) with only sparse,
// bright stars (Scene.tsx); a surface view instead fills the frame with the lit globe
// or its streamed terrain. A "space" pixel's channel sum stays below this — well above
// pure background but far under any lit globe pixel, and the few bright stars sit above
// it (so they don't count as space).
const SPACE_MAX_CHANNEL_SUM = 60;

/**
 * Fraction of sampled pixels that are dark "space" background. This is a
 * viewpoint-independent gauge of how zoomed-out the camera is: highest when the whole
 * globe sits in a field of space, lower at the oblique entry-cone view (which still
 * shows sky around the framed cone). The switch-sites journey uses it to tell a reset *through the globe* (a
 * background spike between two deep views) apart from a straight cut from one site to the
 * next (no spike).
 */
export function backgroundFraction(image: DecodedImage): number {
  let sampled = 0;
  let dark = 0;
  for (let pixel = 0; pixel < image.width * image.height; pixel += CHANGE_SAMPLE_STRIDE) {
    const offset = pixel * 4;
    sampled += 1;
    const sum =
      channel(image.data, offset) +
      channel(image.data, offset + 1) +
      channel(image.data, offset + 2);
    if (sum <= SPACE_MAX_CHANNEL_SUM) dark += 1;
  }
  return sampled > 0 ? dark / sampled : 0;
}

// The two marker layers differ only by core colour, so detection is parameterized
// over a core predicate. Landings render a white dot (LandingPoints), the
// Meteoritical Bulletin layer an amber dot (MetbullPoints); both share the stark
// black border, so the dark-border and lit-globe checks below separate either from
// stars and snow. `MarkerColor` selects which layer to count.
export type MarkerColor = "white" | "amber";

// A landing marker's core is a white dot (see LandingPoints.makeCircleTexture).
function isWhiteCorePixel(red: number, green: number, blue: number): boolean {
  return red >= 200 && green >= 200 && blue >= 200;
}

// A metbull marker's core is amber, rgba(255,179,64) (see MetbullPoints.makeCircleTexture).
// Warm and bright in red, mid green, low blue — the low-blue gate is what keeps it
// distinct from the white core (blue ≥ 200 there).
function isAmberCorePixel(red: number, green: number, blue: number): boolean {
  return red >= 200 && green >= 120 && green <= 215 && blue <= 130 && red - blue >= 90;
}

const CORE_PREDICATE: Record<MarkerColor, (r: number, g: number, b: number) => boolean> = {
  white: isWhiteCorePixel,
  amber: isAmberCorePixel,
};

function coreMask(
  image: DecodedImage,
  isCore: (red: number, green: number, blue: number) => boolean,
): Uint8Array {
  const mask = new Uint8Array(image.width * image.height);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const offset = pixel * 4;
    if (
      isCore(
        channel(image.data, offset),
        channel(image.data, offset + 1),
        channel(image.data, offset + 2),
      )
    ) {
      mask[pixel] = 1;
    }
  }
  return mask;
}

function whiteCoreMask(image: DecodedImage): Uint8Array {
  return coreMask(image, isWhiteCorePixel);
}

/**
 * 4-connected components over a 0/1 mask, with each blob's area, centroid and
 * radius. Iterative flood fill (explicit stack) so a large region can't blow the
 * call stack.
 */
function connectedComponents(mask: Uint8Array, width: number, height: number): Cluster[] {
  const visited = new Uint8Array(mask.length);
  const clusters: Cluster[] = [];
  const stack: number[] = [];

  for (let seed = 0; seed < mask.length; seed++) {
    if (mask[seed] !== 1 || visited[seed] === 1) continue;

    const members: number[] = [];
    let sumX = 0;
    let sumY = 0;
    stack.push(seed);
    visited[seed] = 1;

    while (stack.length > 0) {
      const pixel = stack.pop() ?? 0;
      const column = pixel % width;
      const row = (pixel - column) / width;
      members.push(pixel);
      sumX += column;
      sumY += row;

      const neighbors = [
        column > 0 ? pixel - 1 : -1,
        column < width - 1 ? pixel + 1 : -1,
        row > 0 ? pixel - width : -1,
        row < height - 1 ? pixel + width : -1,
      ];
      for (const neighbor of neighbors) {
        if (neighbor >= 0 && mask[neighbor] === 1 && visited[neighbor] === 0) {
          visited[neighbor] = 1;
          stack.push(neighbor);
        }
      }
    }

    const area = members.length;
    const centroid = { x: sumX / area, y: sumY / area };
    let radius = 0.5;
    for (const pixel of members) {
      const column = pixel % width;
      const row = (pixel - column) / width;
      radius = Math.max(radius, Math.hypot(column - centroid.x, row - centroid.y));
    }
    clusters.push({ centroid, area, radius });
  }

  return clusters;
}

// Mean pixel brightness (sum of the three channels) over an annulus around a
// point. Used twice: a tight ring catches the marker's black border; a wider ring
// checks the marker sits on the lit globe (not in dark space, i.e. a star).
function annulusBrightness(
  image: DecodedImage,
  point: Point,
  innerRadius: number,
  outerRadius: number,
): number {
  let sum = 0;
  let count = 0;
  const span = Math.ceil(outerRadius);
  for (let dy = -span; dy <= span; dy += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const distance = Math.hypot(dx, dy);
      if (distance < innerRadius || distance > outerRadius) continue;
      const sampleX = Math.round(point.x + dx);
      const sampleY = Math.round(point.y + dy);
      if (sampleX < 0 || sampleY < 0 || sampleX >= image.width || sampleY >= image.height) continue;
      const offset = (sampleY * image.width + sampleX) * 4;
      sum +=
        channel(image.data, offset) +
        channel(image.data, offset + 1) +
        channel(image.data, offset + 2);
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

function withinRect(point: Point, rect: PixelRect | null): boolean {
  if (!rect) return false;
  return (
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
  );
}

function maskHasMemberNear(
  mask: Uint8Array,
  width: number,
  height: number,
  point: Point,
  radius: number,
): boolean {
  const minX = Math.max(0, Math.floor(point.x - radius));
  const maxX = Math.min(width - 1, Math.ceil(point.x + radius));
  const minY = Math.max(0, Math.floor(point.y - radius));
  const maxY = Math.min(height - 1, Math.ceil(point.y + radius));
  for (let row = minY; row <= maxY; row++) {
    for (let column = minX; column <= maxX; column++) {
      if (
        mask[row * width + column] === 1 &&
        Math.hypot(column - point.x, row - point.y) <= radius
      ) {
        return true;
      }
    }
  }
  return false;
}

// A real marker is a small white core, ringed by the stark black border, sitting
// on the lit globe. The border ring is dark (separates markers from snow/ice, which
// have bright surroundings); the wider ring is lit (separates markers from stars,
// which sit in near-black space). MAX area drops large white fields (cloud/ice).
const MAX_MARKER_AREA = 300;
const BORDER_MAX_BRIGHTNESS = 240; // black ring: mean channel-sum stays low
const GLOBE_MIN_BRIGHTNESS = 150; // lit globe beyond the ring

function markerClusters(
  image: DecodedImage,
  exclude: PixelRect | null,
  color: MarkerColor = "white",
): Cluster[] {
  const mask = coreMask(image, CORE_PREDICATE[color]);
  return connectedComponents(mask, image.width, image.height).filter(
    (cluster) =>
      cluster.area <= MAX_MARKER_AREA &&
      !withinRect(cluster.centroid, exclude) &&
      annulusBrightness(image, cluster.centroid, cluster.radius + 1, cluster.radius + 3.5) <
        BORDER_MAX_BRIGHTNESS &&
      annulusBrightness(image, cluster.centroid, cluster.radius + 5, cluster.radius + 16) >
        GLOBE_MIN_BRIGHTNESS,
  );
}

function byDistanceTo(preferred: Point) {
  return (left: Cluster, right: Cluster): number =>
    Math.hypot(left.centroid.x - preferred.x, left.centroid.y - preferred.y) -
    Math.hypot(right.centroid.x - preferred.x, right.centroid.y - preferred.y);
}

/** Visible, pickable landing markers, nearest to `preferred` first (decoded px). */
export function findMarkers(
  image: DecodedImage,
  preferred: Point,
  exclude: PixelRect | null = null,
): Point[] {
  return markerClusters(image, exclude)
    .sort(byDistanceTo(preferred))
    .map((cluster) => cluster.centroid);
}

/**
 * Count the visible markers of one layer (by core `color`) on the globe. Used by
 * the layer-toggle journey to assert a layer's spots appear/vanish when its
 * checkbox flips. `exclude` masks out the control panel so its chrome (incl. the
 * amber count badge) is never mistaken for a marker.
 */
export function countMarkers(
  image: DecodedImage,
  color: MarkerColor,
  exclude: PixelRect | null = null,
): number {
  return markerClusters(image, exclude, color).length;
}

// How far off a marker we hover, and how clear that spot must be. The probe sits
// well outside any visible marker (no white core within CLEAR_RADIUS), so a
// correctly-sized pick region would never select a site from there — only the
// zoom-in bug (pick radius ≫ visible radius) does.
const PROBE_OFFSET_PX = 26;
const CLEAR_RADIUS = 10;
// Compass directions to try for a clear probe spot beside a marker.
const PROBE_DIRECTIONS: Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: -1 },
];

/**
 * Find a marker near `preferred` plus a probe point just off it, in clear space
 * (no white marker core within CLEAR_RADIUS). The driver hovers the probe: if a
 * site is selected from there, the hover position and the indicator's rendered
 * position have desynced. Returns null when no isolated marker is in view.
 */
export function findOffMarkerProbe(
  image: DecodedImage,
  preferred: Point,
  exclude: PixelRect | null = null,
): { marker: Point; probe: Point } | null {
  const mask = whiteCoreMask(image);
  for (const cluster of markerClusters(image, exclude).sort(byDistanceTo(preferred))) {
    const reach = cluster.radius + PROBE_OFFSET_PX;
    for (const direction of PROBE_DIRECTIONS) {
      const length = Math.hypot(direction.x, direction.y);
      const probe: Point = {
        x: cluster.centroid.x + (direction.x / length) * reach,
        y: cluster.centroid.y + (direction.y / length) * reach,
      };
      if (probe.x < 0 || probe.y < 0 || probe.x >= image.width || probe.y >= image.height) continue;
      if (withinRect(probe, exclude)) continue;
      if (!maskHasMemberNear(mask, image.width, image.height, probe, CLEAR_RADIUS)) {
        return { marker: cluster.centroid, probe };
      }
    }
  }
  return null;
}
