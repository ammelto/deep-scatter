import { world } from "./world";
import type { Entity } from "./entity";

/**
 * A component is plain data; a `ComponentStore` is the column that maps entities
 * to one component's data. There is no entity object to inspect — systems ask
 * stores `has`/`get` and let the World intersect them by composition.
 *
 * Each store registers itself with the world on construction, so `world.destroy`
 * can detach an entity from every component without anyone maintaining a list.
 */
export class ComponentStore<T> {
  private readonly byEntity = new Map<Entity, T>();

  constructor(
    /** Identifier for the component, handy in logs and tooling. */
    readonly name: string,
  ) {
    world.registerStore(this);
  }

  /** Attach (or overwrite) this component on an entity. Returns the value. */
  set(entity: Entity, value: T): T {
    this.byEntity.set(entity, value);
    return value;
  }

  /** Read this component, or `undefined` if the entity doesn't have it. */
  get(entity: Entity): T | undefined {
    return this.byEntity.get(entity);
  }

  /** Whether the entity currently carries this component. */
  has(entity: Entity): boolean {
    return this.byEntity.has(entity);
  }

  /** Detach this component from an entity. */
  remove(entity: Entity): void {
    this.byEntity.delete(entity);
  }

  /** Every entity that currently carries this component. */
  entities(): IterableIterator<Entity> {
    return this.byEntity.keys();
  }

  /** How many entities carry it — used to start queries from the smallest set. */
  get size(): number {
    return this.byEntity.size;
  }
}
