import { useEffect, useMemo } from "react";
import ThreeGlobe from "three-globe";
import { world } from "../../ecs/core";
import { spawnGlobe } from "../../ecs/entities";
import { TILE_MAX_LEVEL } from "./tileSources";
import { LandingPoints } from "../points/LandingPoints";
import { MetbullPoints } from "../points/MetbullPoints";
import { StrewnField } from "../points/StrewnField";
import { UncertaintyCone } from "../cone/UncertaintyCone";
import { SiteConeWedge } from "../cone/SiteConeWedge";
import { StrewnHeatmap } from "../points/StrewnHeatmap";
import { SceneTilePreloader } from "./SceneTilePreloader";
import { SiteGeometryLoader } from "../runtime/SiteGeometryLoader";

// three-globe ships these example textures; swap for your own assets later.
const EARTH_TEXTURE = "https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg";
const BUMP_TEXTURE = "https://unpkg.com/three-globe/example/img/earth-topology.png";

/**
 * Builds the three-globe object, drops it into the R3F scene graph as a
 * `<primitive>`, and registers it with the ECS world as the singleton globe
 * entity. Systems then take over driving its configuration and transform.
 *
 * three-globe uses a radius of 100 world units, so the camera in <Scene> sits
 * a few hundred units back.
 */
export function Globe() {
  const object = useMemo(
    () =>
      new ThreeGlobe()
        .globeImageUrl(EARTH_TEXTURE)
        .bumpImageUrl(BUMP_TEXTURE)
        .showAtmosphere(true)
        // Tile engine: the base texture shows at low zoom; satellite tiles stream
        // in up to this level as the camera nears the surface. The actual on/off
        // url is applied per-frame by globeConfigSystem (bound to the UI toggle).
        .globeTileEngineMaxLevel(TILE_MAX_LEVEL),
    [],
  );

  useEffect(() => {
    const entity = spawnGlobe(object);
    return () => {
      world.destroy(entity);
    };
  }, [object]);

  // The landings layer is mounted *inside* the globe primitive, so it becomes a
  // child of the globe object and inherits its rotation.
  return (
    <primitive object={object}>
      <LandingPoints globe={object} />
      <MetbullPoints globe={object} />
      <StrewnField globe={object} />
      <UncertaintyCone globe={object} />
      <SiteConeWedge globe={object} />
      <SceneTilePreloader />
      <StrewnHeatmap globe={object} />
      <SiteGeometryLoader />
    </primitive>
  );
}
