import { createStore } from "jotai";

/**
 * A single vanilla jotai store shared by the React UI and the (non-React) ECS
 * systems. The UI mutates atoms through hooks bound to this store, and systems
 * read the same atoms with `store.get(atom)`. This is the bridge that lets the
 * HTML UI drive the simulation without prop-drilling or context inside useFrame.
 */
export const store = createStore();
