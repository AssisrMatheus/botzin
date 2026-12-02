# Projectile glow shadows

NovaGun uses the grenade launcher projectile shape. Its converted `lenz` primitive has four vertices and an additive DTS material. Registering the projectile holder in Modern used to include that rectangle in the sun shadow map.

The lighting traversal now skips casting for meshes whose materials are all additive. The shadow-level test registers an additive child on a solid caster and checks both flags at every Modern quality level. The world_1 sink's FX pose and NovaGun weapon lever exercise the original shape near the ground.
