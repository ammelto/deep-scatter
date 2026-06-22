import type { Entity } from "./entity";
import type { ComponentStore } from "./component";

/** Maps a tuple of component stores to the tuple of values they hold. */
type ComponentValues<S extends readonly ComponentStore<unknown>[]> = {
  [K in keyof S]: S[K] extends ComponentStore<infer T> ? T : never;
};

/**
 * The World owns the flat set of live entity ids and the set of component
 * stores. An entity is just an id (see ./entity) with no shape of its
 * own — what an entity *is* emerges entirely from which stores hold data for it.
 * Systems select entities by that composition through `query`/`view`. This is
 * the deliberate departure from an archetype/object-bag ECS: nothing forces a
 * fixed set of fields onto an entity.
 */
export class World {
  private nextId = 1;
  /** Every live entity id. */
  readonly entities = new Set<Entity>();
  /** Every registered store, so `destroy` can detach an entity from all of them. */
  private readonly stores = new Set<ComponentStore<unknown>>();

  /** Component stores call this from their constructor to join the world. */
  registerStore(store: ComponentStore<unknown>): void {
    this.stores.add(store);
  }

  /** Mint a fresh entity. It carries no data until components are attached. */
  create(): Entity {
    const entity = this.nextId++;
    this.entities.add(entity);
    return entity;
  }

  /** Remove an entity and detach it from every component store. */
  destroy(entity: Entity): void {
    for (const store of this.stores) store.remove(entity);
    this.entities.delete(entity);
  }

  /**
   * Yield every entity that carries *all* of the given components. Iterates the
   * smallest store and filters by the rest, so the number of `has` checks stays
   * minimal. This intersection is the composition match that decides which
   * entities a system touches.
   */
  *query(...stores: ComponentStore<unknown>[]): Generator<Entity> {
    if (stores.length === 0) return;
    let smallest = stores[0];
    for (const store of stores) {
      if (store.size < smallest.size) smallest = store;
    }
    outer: for (const entity of smallest.entities()) {
      for (const store of stores) {
        if (!store.has(entity)) continue outer;
      }
      yield entity;
    }
  }

  /**
   * Like `query`, but yields each matching entity together with the component
   * values it matched on — `[entity, ...components]`, typed in the order the
   * stores were passed. Lets systems read components without re-fetching or
   * null-checking.
   */
  *view<S extends ComponentStore<unknown>[]>(
    ...stores: S
  ): Generator<[Entity, ...ComponentValues<S>]> {
    for (const entity of this.query(...stores)) {
      yield [entity, ...stores.map((store) => store.get(entity))] as [
        Entity,
        ...ComponentValues<S>,
      ];
    }
  }

  /**
   * The first `view` match as `[entity, ...components]`, or `undefined` if none.
   * A convenience for singletons (the globe, the viewer) where a system wants the
   * one entity that carries a composition rather than looping over a set of one.
   */
  first<S extends ComponentStore<unknown>[]>(
    ...stores: S
  ): [Entity, ...ComponentValues<S>] | undefined {
    for (const match of this.view(...stores)) return match;
    return undefined;
  }
}

/** The one and only world. Import this wherever you touch entities or systems. */
export const world = new World();
