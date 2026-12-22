/** Meshes, sprites and lights on this layer also show up in the ice reflection. */
export const REFLECT_LAYER = 1;
/** What the arena light sees when it draws the players' moving shadows. */
export const SHADOW_LAYER = 2;
/** The light stand-in body: in the reflection and the shadows, never in the picture itself. */
export const LIGHT_BODY_LAYERS = (1 << REFLECT_LAYER) | (1 << SHADOW_LAYER);
