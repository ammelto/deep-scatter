# Architecture

This document records the key architectural decisions behind Deep Scatter — most
notably the entity-component-system (ECS) at its core — and the reasoning behind
them, so the trade-offs are explicit rather than rediscovered later.

## The ECS

Deep Scatter uses a **traditional, data-oriented ECS**:

- **An entity is just an id** (`type Entity = number`). It has no shape of its
  own — see `src/ecs/core/entity.ts`.
- **Components are plain data held in per-component stores.** Each component
  lives in its own `ComponentStore<T>` (a `Map<Entity, T>`) under
  `src/ecs/components/`; the `ComponentStore` machinery itself is the engine's
  (`src/ecs/core/component.ts`). A component is attached to an entity by writing
  into its store; it has no presence on any "entity object."
- **Systems match entities by composition.** A system asks the world for the
  entities that carry a given set of components and operates on them —
  `world.view(globe, spin)` / `world.query(globe, spin)` in
  `src/ecs/core/world.ts`. The query intersects the relevant stores (starting
  from the smallest) rather than consulting a fixed entity type.

### Engine vs. application content

The generic ECS **runtime engine** is isolated under `src/ecs/core/` — the
machinery that powers the ECS without knowing about any particular component,
system, or entity. The actual application content (the components, systems, and
entities that make up _this_ app) sits alongside it and imports the engine from
`../core`. This keeps the reusable machinery cleanly separable from the
domain-specific content built on top of it.

```
src/ecs/
├── core/               # the ECS runtime engine (generic machinery)
│   ├── world.ts        #   World: entity ids + store registry + query/view
│   ├── entity.ts       #   the bare entity id type
│   ├── component.ts    #   ComponentStore: the per-component data column
│   ├── scheduler.ts    #   System type + register/run for the per-frame loop
│   └── index.ts        #   barrel: the engine's public surface
├── entities/           # composition "prefabs" for this app (e.g. spawnGlobe)
├── components/         # one data-only component per file, each a ComponentStore
└── systems/            # this app's behaviour: bootstrap + the per-frame systems
```

### Why not object-bag entities?

An earlier iteration modelled entities as a single optional-field object
(`type Entity = { name?, globe?, object3d?, spin? }`) and queried by which keys
were present. That is the idiomatic shape for object-bag libraries, but it has a
cost we wanted to avoid: **the shared `Entity` type becomes an implicit
archetype.** Every entity is described by — and visible against — the union of
all possible components, which couples unrelated parts of the world together and
nudges the design toward "one big entity shape" rather than free composition.

Making the entity a bare id and moving each member into its own store removes
that coupling. An entity is defined purely by the components attached to it, and
systems are triggered purely by the composition of those components — which is
the property we wanted.

## Libraries we considered

A "real" ECS for a JS/TS project would normally reach for a library. We
evaluated the main options:

| Library            | Entity model | Component storage                   | Notes                                                                                                                                                         |
| ------------------ | ------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Koota** (pmndrs) | numeric id   | "traits" — SoA or object refs       | Best ecosystem fit (same authors as `@react-three/fiber`/`drei`); React hooks; stores object refs cleanly.                                                    |
| **bitECS**         | integer id   | strict SoA / TypedArrays            | The canonical traditional ECS; maximum performance, but stores only numbers, so object handles (`ThreeGlobe`, `Object3D`) need external `eid`-indexed tables. |
| **becsy**          | id           | archetype tables, schema components | EnTT/Bevy-style, `SharedArrayBuffer` threading; heavier than needed here.                                                                                     |
| **thyseus**        | id           | archetypal, schema components       | Bevy-style API, threading-oriented; also heavier than needed here.                                                                                            |
| **miniplex**       | object-bag   | fields on an entity object          | The model we deliberately moved away from (see above).                                                                                                        |

## Decision: implement our own

We chose to **hand-roll the ECS** rather than adopt a library. The rationale:

- **This is a demonstration project.** A small, transparent implementation
  (entity ids, component stores, a composition query, a tiny scheduler) makes
  the ECS pattern legible end-to-end — there is no framework magic between the
  UI, the components, and the systems. That clarity is the point.
- **The scope is tiny.** A handful of entities whose components are mostly
  object references. The full machinery of a production ECS (archetype tables,
  SoA TypedArrays, threading) would add ceremony without paying for itself at
  this size.
- **No object-bag baggage.** Our implementation already gives us the id-based,
  composition-driven model we wanted, with zero dependencies.

**This does not scale.** Our stores are `Map`-backed (array-of-structures) with
linear-ish query intersection — fine for a scene of a few entities, but it
forgoes the cache-friendly SoA layout, archetype indexing, and query caching
that make real ECS engines fast. If Deep Scatter grows to thousands of entities or
becomes performance-sensitive, **the right move is to pull in a library** —
most likely **Koota**, given the existing pmndrs stack, or **bitECS** if the
workload becomes numeric and throughput-bound. The current module boundaries
(`entities` / `components` / `systems`) are intended to keep that migration
localized.
