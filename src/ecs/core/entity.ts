/**
 * An entity is nothing but an opaque id. It has no fields of its own — attach
 * components (see ../components) to give it data, and systems pick it up purely
 * by which components it carries. Making the entity a bare id is the whole
 * point: there is no shared `Entity` shape that could force unwanted members
 * (an implicit archetype) onto everything in the world.
 */
export type Entity = number;
