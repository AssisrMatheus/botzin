// Original presentation data from the decompiled base/server scripts. Each row cites its declaring datablock.
// spec: docs/specs/game/engine/effects.md#kits-and-triggers

export const WEAPON_PROJECTILES = {
  AssaultPistol: {
    cite: 'script:base/server/weapons/assaultpistol.cs:49',
    dry: 'WeaponBoltEmitter2Fast',
    explosion: 'AssaultPistolExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'AssaultPistolExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  AssaultRifle: {
    cite: 'script:base/server/weapons/assaultrifle.cs:83',
    dry: 'WeaponBoltEmitter3',
    explosion: 'AssaultRifleExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'AssaultRifleWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  CyclonePistol: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:83',
    dry: 'WeaponBoltEmitter1',
    explosion: 'CyclonePistolExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'CyclonePistolWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  DualCannon: {
    cite: 'script:base/server/weapons/dualcannon.cs:82',
    dry: 'WeaponBoltEmitter5',
    explosion: 'DualCannonExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'DualCannonWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  DualCannonG2: {
    cite: 'script:base/server/weapons/dualcannong2.cs:49',
    dry: 'WeaponBoltEmitter8',
    explosion: 'DualCannonG2Explosion',
    splash: '',
    underwaterExplosion: 'DualCannonG2Explosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  FlakCannon: {
    cite: 'script:base/server/weapons/flakcannon.cs:80',
    dry: 'WeaponBoltEmitter8',
    explosion: 'FlakCannonExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'FlakCannonWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  GluePistol: {
    cite: 'script:base/server/weapons/gluepistol.cs:83',
    dry: 'WeaponBoltEmitter1',
    explosion: 'GluePistolExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'GluePistolWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  GrenadeLauncher: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:83',
    dry: 'WeaponBoltEmitter6',
    explosion: 'GrenadeLauncherExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'GrenadeLauncherWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  GuidedMissile: {
    cite: 'script:base/server/weapons/guidedmissile.cs:82',
    dry: 'WeaponBoltEmitter2',
    explosion: 'GuidedMissileExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'GuidedMissileWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  GuidedTeleport: {
    cite: 'script:base/server/weapons/guidedteleport.cs:16',
    dry: 'WeaponBoltEmitterFastBlue',
    explosion: '',
    splash: 'WeaponSplash1',
    underwaterExplosion: '',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightDualCannon: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:82',
    dry: 'WeaponBoltEmitter5',
    explosion: 'LightDualCannonExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightDualCannonWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightDualCannonG2: {
    cite: 'script:base/server/weapons/lightdualcannong2.cs:49',
    dry: 'WeaponBoltEmitter8',
    explosion: 'LightDualCannonG2Explosion',
    splash: '',
    underwaterExplosion: 'LightDualCannonG2Explosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightFlakCannon: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:80',
    dry: 'WeaponBoltEmitter8',
    explosion: 'LightFlakCannonExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightFlakCannonWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightRocketLauncher: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:76',
    dry: 'WeaponBoltEmitter4',
    explosion: 'LightRocketLauncherExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightRocketLauncherWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightRollingGrenade: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:83',
    dry: 'WeaponBoltEmitter6',
    explosion: 'LightRollingGrenadeExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightRollingGrenadeWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightSniperRifle: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:57',
    dry: 'WeaponBoltEmitter2',
    explosion: 'LightSniperRifleExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightSniperRifleWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightSubFlakCannon: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:57',
    dry: 'HeavyDamageSmoke',
    explosion: 'LightSubFlakCannonMainExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightSubFlakCannonMainExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  LightSubFlakCannonSubProjectile: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:92',
    dry: '',
    explosion: 'LightSubFlakCannonSubExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'LightSubFlakCannonSubExplosion',
    wet: ''
  },
  LightVulcanGun: {
    cite: 'script:base/server/weapons/lightvulcangun.cs:42',
    dry: 'WeaponBoltEmitterFastBlack',
    explosion: 'LightVulcanGunExplosion',
    splash: '',
    underwaterExplosion: '',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  MachineGun: {
    cite: 'script:base/server/weapons/machinegun.cs:57',
    dry: 'WeaponBoltEmitter8',
    explosion: 'MachineGunExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: '',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  NovaGun: {
    cite: 'script:base/server/weapons/novagun.cs:68',
    dry: '',
    explosion: 'NovaGunExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'NovaGunWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  RocketLauncher: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:76',
    dry: 'WeaponBoltEmitter4',
    explosion: 'RocketLauncherExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'RocketLauncherWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  RollingGrenade: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:83',
    dry: 'WeaponBoltEmitter6',
    explosion: 'RollingGrenadeExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'RollingGrenadeWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  SingleCannon: {
    cite: 'script:base/server/weapons/singlecannon.cs:84',
    dry: 'WeaponBoltEmitter5',
    explosion: 'SingleCannonExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'SingleCannonWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  SniperRifle: {
    cite: 'script:base/server/weapons/sniperrifle.cs:68',
    dry: 'WeaponBoltEmitter2',
    explosion: 'SniperRifleExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'SniperRifleWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  SubFlakCannon: {
    cite: 'script:base/server/weapons/subflakcannon.cs:57',
    dry: 'HeavyDamageSmoke',
    explosion: 'SubFlakCannonMainExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'SubFlakCannonWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  SubFlakCannonSubProjectile: {
    cite: 'script:base/server/weapons/subflakcannon.cs:92',
    dry: '',
    explosion: 'SubFlakCannonSubExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'SubFlakCannonWaterExplosion',
    wet: ''
  },
  TeleportGun: {
    cite: 'script:base/server/weapons/teleportgun.cs:40',
    dry: 'WeaponBoltEmitter7',
    explosion: '',
    splash: 'WeaponSplash1',
    underwaterExplosion: '',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  VulcanGun: {
    cite: 'script:base/server/weapons/vulcangun.cs:42',
    dry: 'WeaponBoltEmitterFastBlack',
    explosion: 'VulcanGunExplosion',
    splash: '',
    underwaterExplosion: 'VulcanGunWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  },
  WallPistol: {
    cite: 'script:base/server/weapons/wallpistol.cs:54',
    dry: 'WeaponBoltEmitter8',
    explosion: 'WallPistolExplosion',
    splash: 'WeaponSplash1',
    underwaterExplosion: 'WallPistolWaterExplosion',
    wet: 'WeaponBoltBubbleEmitter1'
  }
} as const;

/**
 * Projectile orbit settings differing from the common SingleCannon settings
 * (guidedmissile.cs:108–110, guidedteleport.cs:40–42, wallpistol.cs:80–82).
 */
export const PROJECTILE_CAMERA: Readonly<
  Record<
    string,
    undefined | { readonly distance: number; readonly pitch: number }
  >
> = {
  GuidedMissile: { distance: 4 - 0.2, pitch: 0.18 },
  GuidedTeleport: { distance: 8 - 0.2, pitch: 0.18 },
  WallPistol: { distance: 18 - 8, pitch: 0.2 }
};

export const FIRE_SOUNDS = {
  AssaultPistol: {
    cite: 'script:base/server/weapons/assaultpistol.cs:235',
    profile: 'AssaultPistolFireSound'
  },
  AssaultRifle: {
    cite: 'script:base/server/weapons/assaultrifle.cs:280',
    profile: 'AssaultRifleFireSound'
  },
  CyclonePistol: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:278',
    profile: 'CyclonePistolFireSound'
  },
  DecoyProducer: {
    cite: 'script:base/server/weapons/decoyproducer.cs:212',
    profile: 'DecoyProducerFireSound'
  },
  DualCannon: {
    cite: 'script:base/server/weapons/dualcannon.cs:292',
    profile: 'DualCannonFireSound'
  },
  DualCannonG2: {
    cite: 'script:base/server/weapons/dualcannong2.cs:245',
    profile: 'DualCannonG2FireSound'
  },
  FlakCannon: {
    cite: 'script:base/server/weapons/flakcannon.cs:280',
    profile: 'FlakCannonFireSound'
  },
  GluePistol: {
    cite: 'script:base/server/weapons/gluepistol.cs:279',
    profile: 'GluePistolFireSound'
  },
  GrenadeLauncher: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:285',
    profile: 'GrenadeLauncherFireSound'
  },
  GuidedMissile: {
    cite: 'script:base/server/weapons/guidedmissile.cs:286',
    profile: 'GuidedMissileFireSound'
  },
  GuidedTeleport: {
    cite: 'script:base/server/weapons/guidedteleport.cs:215',
    profile: 'GuidedTeleportFireSound'
  },
  LightDualCannon: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:292',
    profile: 'LightDualCannonFireSound'
  },
  LightDualCannonG2: {
    cite: 'script:base/server/weapons/lightdualcannong2.cs:244',
    profile: 'LightDualCannonG2FireSound'
  },
  LightFlakCannon: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:280',
    profile: 'LightFlakCannonFireSound'
  },
  LightRocketLauncher: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:279',
    profile: 'LightRocketLauncherFireSound'
  },
  LightRollingGrenade: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:285',
    profile: 'LightRollingGrenadeFireSound'
  },
  LightSniperRifle: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:283',
    profile: 'LightSniperRifleFireSound'
  },
  LightSubFlakCannon: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:315',
    profile: 'LightSubFlakCannonFireSound'
  },
  LightVulcanGun: {
    cite: 'script:base/server/weapons/lightvulcangun.cs:237',
    profile: 'LightVulcanGunFireSound'
  },
  MachineGun: {
    cite: 'script:base/server/weapons/machinegun.cs:281',
    profile: 'MachineGunFireSound'
  },
  NovaGun: {
    cite: 'script:base/server/weapons/novagun.cs:280',
    profile: 'NovaGunFireSound'
  },
  RocketLauncher: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:279',
    profile: 'RocketLauncherFireSound'
  },
  RollingGrenade: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:285',
    profile: 'RollingGrenadeFireSound'
  },
  SingleCannon: {
    cite: 'script:base/server/weapons/singlecannon.cs:279',
    profile: 'SingleCannonFireSound'
  },
  SniperRifle: {
    cite: 'script:base/server/weapons/sniperrifle.cs:283',
    profile: 'SniperRifleFireSound'
  },
  SubFlakCannon: {
    cite: 'script:base/server/weapons/subflakcannon.cs:315',
    profile: 'SubFlakCannonFireSound'
  },
  TeleportGun: {
    cite: 'script:base/server/weapons/teleportgun.cs:249',
    profile: 'TeleportGunFireSound'
  },
  VulcanGun: {
    cite: 'script:base/server/weapons/vulcangun.cs:236',
    profile: 'VulcanGunFireSound'
  },
  WallPistol: {
    cite: 'script:base/server/weapons/wallpistol.cs:305',
    profile: 'WallPistolFireSound'
  }
} as const;

export const IMPACT_SOUNDS = {
  AssaultPistolExplosion: {
    cite: 'script:base/server/weapons/assaultpistol.cs:17',
    profile: 'AssaultPistolExplosionSound'
  },
  AssaultRifleExplosion: {
    cite: 'script:base/server/weapons/assaultrifle.cs:23',
    profile: 'AssaultRifleExplosionSound'
  },
  AssaultRifleWaterExplosion: {
    cite: 'script:base/server/weapons/assaultrifle.cs:54',
    profile: 'AssaultRifleExplosionSound'
  },
  CyclonePistolExplosion: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:22',
    profile: 'CyclonePistolExplosionSound'
  },
  CyclonePistolWaterExplosion: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:54',
    profile: 'CyclonePistolExplosionSound'
  },
  DualCannonExplosion: {
    cite: 'script:base/server/weapons/dualcannon.cs:23',
    profile: 'DualCannonExplosionSound'
  },
  DualCannonG2Explosion: {
    cite: 'script:base/server/weapons/dualcannong2.cs:17',
    profile: 'DualCannonG2ExplosionSound'
  },
  DualCannonWaterExplosion: {
    cite: 'script:base/server/weapons/dualcannon.cs:53',
    profile: 'DualCannonExplosionSound'
  },
  FlakCannonExplosion: {
    cite: 'script:base/server/weapons/flakcannon.cs:23',
    profile: 'FlakCannonExplosionSound'
  },
  FlakCannonWaterExplosion: {
    cite: 'script:base/server/weapons/flakcannon.cs:51',
    profile: 'FlakCannonExplosionSound'
  },
  GluePistolExplosion: {
    cite: 'script:base/server/weapons/gluepistol.cs:23',
    profile: 'GluePistolExplosionSound'
  },
  GluePistolWaterExplosion: {
    cite: 'script:base/server/weapons/gluepistol.cs:54',
    profile: 'GluePistolExplosionSound'
  },
  GrenadeLauncherExplosion: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:23',
    profile: 'GrenadeLauncherExplosionSound'
  },
  GrenadeLauncherWaterExplosion: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:54',
    profile: 'GrenadeLauncherExplosionSound'
  },
  GuidedMissileExplosion: {
    cite: 'script:base/server/weapons/guidedmissile.cs:22',
    profile: 'GuidedMissileExplosionSound'
  },
  GuidedMissileWaterExplosion: {
    cite: 'script:base/server/weapons/guidedmissile.cs:53',
    profile: 'GuidedMissileExplosionSound'
  },
  LightDualCannonExplosion: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:23',
    profile: 'LightDualCannonExplosionSound'
  },
  LightDualCannonG2Explosion: {
    cite: 'script:base/server/weapons/lightdualcannong2.cs:17',
    profile: 'LightDualCannonG2ExplosionSound'
  },
  LightDualCannonWaterExplosion: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:53',
    profile: 'LightDualCannonExplosionSound'
  },
  LightFlakCannonExplosion: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:23',
    profile: 'LightFlakCannonExplosionSound'
  },
  LightFlakCannonWaterExplosion: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:51',
    profile: 'LightFlakCannonExplosionSound'
  },
  LightRocketLauncherExplosion: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:23',
    profile: 'LightRocketLauncherExplosionSound'
  },
  LightRocketLauncherWaterExplosion: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:47',
    profile: 'LightRocketLauncherExplosionSound'
  },
  LightRollingGrenadeExplosion: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:23',
    profile: 'LightRollingGrenadeExplosionSound'
  },
  LightRollingGrenadeWaterExplosion: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:54',
    profile: 'LightRollingGrenadeExplosionSound'
  },
  LightSniperRifleExplosion: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:23',
    profile: 'LightSniperRifleExplosionSound'
  },
  LightSniperRifleWaterExplosion: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:39',
    profile: 'LightSniperRifleExplosionSound'
  },
  LightSubFlakCannonMainExplosion: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:17',
    profile: 'LightSubFlakCannonMainExplosionSound'
  },
  LightSubFlakCannonSubExplosion: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:25',
    profile: 'LightSubFlakCannonSubExplosionSound'
  },
  LightVulcanGunExplosion: {
    cite: 'script:base/server/weapons/lightvulcangun.cs:17',
    profile: 'LightVulcanGunExplosionSound'
  },
  MachineGunExplosion: {
    cite: 'script:base/server/weapons/machinegun.cs:17',
    profile: 'MachineGunExplosionSound'
  },
  NovaGunExplosion: {
    cite: 'script:base/server/weapons/novagun.cs:23',
    profile: 'NovaGunExplosionSound'
  },
  NovaGunWaterExplosion: {
    cite: 'script:base/server/weapons/novagun.cs:39',
    profile: 'NovaGunExplosionSound'
  },
  RocketLauncherExplosion: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:23',
    profile: 'RocketLauncherExplosionSound'
  },
  RocketLauncherWaterExplosion: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:47',
    profile: 'RocketLauncherExplosionSound'
  },
  RollingGrenadeExplosion: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:23',
    profile: 'RollingGrenadeExplosionSound'
  },
  RollingGrenadeWaterExplosion: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:54',
    profile: 'RollingGrenadeExplosionSound'
  },
  SingleCannonExplosion: {
    cite: 'script:base/server/weapons/singlecannon.cs:23',
    profile: 'SingleCannonExplosionSound'
  },
  SingleCannonWaterExplosion: {
    cite: 'script:base/server/weapons/singlecannon.cs:55',
    profile: 'SingleCannonExplosionSound'
  },
  SniperRifleExplosion: {
    cite: 'script:base/server/weapons/sniperrifle.cs:23',
    profile: 'SniperRifleExplosionSound'
  },
  SniperRifleWaterExplosion: {
    cite: 'script:base/server/weapons/sniperrifle.cs:39',
    profile: 'SniperRifleExplosionSound'
  },
  SubFlakCannonMainExplosion: {
    cite: 'script:base/server/weapons/subflakcannon.cs:17',
    profile: 'SubFlakCannonMainExplosionSound'
  },
  SubFlakCannonSubExplosion: {
    cite: 'script:base/server/weapons/subflakcannon.cs:25',
    profile: 'SubFlakCannonSubExplosionSound'
  },
  SubFlakCannonWaterExplosion: {
    cite: 'script:base/server/weapons/subflakcannon.cs:28',
    profile: 'SubFlakCannonSubExplosionSound'
  },
  VulcanGunExplosion: {
    cite: 'script:base/server/weapons/vulcangun.cs:17',
    profile: 'VulcanGunExplosionSound'
  },
  WallPistolExplosion: {
    cite: 'script:base/server/weapons/wallpistol.cs:22',
    profile: 'WallPistolExplosionSound'
  },
  WallPistolWaterExplosion: {
    cite: 'script:base/server/weapons/wallpistol.cs:38',
    profile: 'WallPistolExplosionSound'
  }
} as const;

export const FLIGHT_SOUNDS = {
  GuidedMissile: 'GuidedMissileProjectileSound',
  GuidedTeleport: 'GuidedTeleportProjectileSound'
} as const;

export const WEAPON_PROFILES = {
  AssaultPistolExplosionSound: {
    cite: 'script:base/server/weapons/assaultpistol.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/assaultpistol_explosion.ogg'
  },
  AssaultPistolFireSound: {
    cite: 'script:base/server/weapons/assaultpistol.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/pistol_g2_firing.ogg'
  },
  AssaultRifleExplosionSound: {
    cite: 'script:base/server/weapons/assaultrifle.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/assaultrifle_explosion.ogg'
  },
  AssaultRifleFireSound: {
    cite: 'script:base/server/weapons/assaultrifle.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/assaultrifle_firing.ogg'
  },
  CyclonePistolExplosionSound: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/cyclonepistol_explosion.ogg'
  },
  CyclonePistolFireSound: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/cyclonepistol_firing.ogg'
  },
  DecoyProducerFireSound: {
    cite: 'script:base/server/weapons/decoyproducer.cs:1',
    description: 'AudioClosest3d',
    file: 'weapons/teleportgun_explosion.ogg'
  },
  DualCannonExplosionSound: {
    cite: 'script:base/server/weapons/dualcannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  DualCannonFireSound: {
    cite: 'script:base/server/weapons/dualcannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/singlecannon_firing.ogg'
  },
  DualCannonG2ExplosionSound: {
    cite: 'script:base/server/weapons/dualcannong2.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/dual_cannon_g2_explosion.ogg'
  },
  DualCannonG2FireSound: {
    cite: 'script:base/server/weapons/dualcannong2.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/dual_cannon_g2_firing.ogg'
  },
  FlakCannonExplosionSound: {
    cite: 'script:base/server/weapons/flakcannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  FlakCannonFireSound: {
    cite: 'script:base/server/weapons/flakcannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/singlecannon_firing.ogg'
  },
  GluePistolExplosionSound: {
    cite: 'script:base/server/weapons/gluepistol.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/gluepistol_explosion.ogg'
  },
  GluePistolFireSound: {
    cite: 'script:base/server/weapons/gluepistol.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/gluepistol_firing.ogg'
  },
  GrenadeLauncherExplosionSound: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/grenadelauncher_explosion.ogg'
  },
  GrenadeLauncherFireSound: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/grenadelauncher_firing.ogg'
  },
  GuidedMissileExplosionSound: {
    cite: 'script:base/server/weapons/guidedmissile.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/guidedmissile_explosion.ogg'
  },
  GuidedMissileFireSound: {
    cite: 'script:base/server/weapons/guidedmissile.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/guidedmissile_firing.ogg'
  },
  GuidedMissileProjectileSound: {
    cite: 'script:base/server/weapons/guidedmissile.cs:16',
    description: 'AudioClosestLooping3d',
    file: 'weapons/guidedmissile_projectile.ogg'
  },
  GuidedTeleportExplosionSound: {
    cite: 'script:base/server/fxdata.cs:2448',
    description: 'AudioClose3d',
    file: 'weapons/guidedteleport_explosion.ogg'
  },
  GuidedTeleportFireSound: {
    cite: 'script:base/server/weapons/guidedteleport.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/teleport_g2_firing.ogg'
  },
  GuidedTeleportProjectileSound: {
    cite: 'script:base/server/weapons/guidedteleport.cs:11',
    description: 'AudioClosestLooping3d',
    file: 'weapons/guidedteleport_projectile.ogg'
  },
  LightDualCannonExplosionSound: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  LightDualCannonFireSound: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/singlecannon_firing.ogg'
  },
  LightDualCannonG2ExplosionSound: {
    cite: 'script:base/server/weapons/lightdualcannong2.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/dual_cannon_g2_lt_explosion.ogg'
  },
  LightDualCannonG2FireSound: {
    cite: 'script:base/server/weapons/lightdualcannong2.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/dual_cannon_g2_lt_firing.ogg'
  },
  LightFlakCannonExplosionSound: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  LightFlakCannonFireSound: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/singlecannon_firing.ogg'
  },
  LightRocketLauncherExplosionSound: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/rocketlauncher_explosion.ogg'
  },
  LightRocketLauncherFireSound: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/rocketlauncher_firing.ogg'
  },
  LightRollingGrenadeExplosionSound: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/grenadelauncher_explosion.ogg'
  },
  LightRollingGrenadeFireSound: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/grenadelauncher_firing.ogg'
  },
  LightSniperRifleExplosionSound: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/assaultrifle_explosion.ogg'
  },
  LightSniperRifleFireSound: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/assaultrifle_firing.ogg'
  },
  LightSubFlakCannonFireSound: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/flak_g2_lt_firing.ogg'
  },
  LightSubFlakCannonMainExplosionSound: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/gluepistol_explosion.ogg'
  },
  LightSubFlakCannonSubExplosionSound: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:19',
    description: 'AudioDefault3d',
    file: 'weapons/dual_cannon_g2_lt_explosion.ogg'
  },
  LightVulcanGunExplosionSound: {
    cite: 'script:base/server/weapons/lightvulcangun.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/vulcan_g2_explosion.ogg'
  },
  LightVulcanGunFireSound: {
    cite: 'script:base/server/weapons/lightvulcangun.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/vulcan_g2_lt_firing.ogg'
  },
  MachineGunExplosionSound: {
    cite: 'script:base/server/weapons/machinegun.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/machinegun_explosion.ogg'
  },
  MachineGunFireSound: {
    cite: 'script:base/server/weapons/machinegun.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/machinegun_firing.ogg'
  },
  NovaGunExplosionSound: {
    cite: 'script:base/server/weapons/novagun.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/rocketlauncher_explosion.ogg'
  },
  NovaGunFireSound: {
    cite: 'script:base/server/weapons/novagun.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/rocketlauncher_firing.ogg'
  },
  RocketLauncherExplosionSound: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/rocketlauncher_explosion.ogg'
  },
  RocketLauncherFireSound: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/rocketlauncher_firing.ogg'
  },
  RollingGrenadeExplosionSound: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/grenadelauncher_explosion.ogg'
  },
  RollingGrenadeFireSound: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/grenadelauncher_firing.ogg'
  },
  SingleCannonExplosionSound: {
    cite: 'script:base/server/weapons/singlecannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  SingleCannonFireSound: {
    cite: 'script:base/server/weapons/singlecannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/singlecannon_firing.ogg'
  },
  SniperRifleExplosionSound: {
    cite: 'script:base/server/weapons/sniperrifle.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/assaultrifle_explosion.ogg'
  },
  SniperRifleFireSound: {
    cite: 'script:base/server/weapons/sniperrifle.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/assaultrifle_firing.ogg'
  },
  SubFlakCannonFireSound: {
    cite: 'script:base/server/weapons/subflakcannon.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/flak_g2_firing.ogg'
  },
  SubFlakCannonMainExplosionSound: {
    cite: 'script:base/server/weapons/subflakcannon.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/gluepistol_explosion.ogg'
  },
  SubFlakCannonSubExplosionSound: {
    cite: 'script:base/server/weapons/subflakcannon.cs:19',
    description: 'AudioDefault3d',
    file: 'weapons/dual_cannon_g2_lt_explosion.ogg'
  },
  TeleportGunFireSound: {
    cite: 'script:base/server/weapons/teleportgun.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/teleportgun_firing.ogg'
  },
  VulcanGunExplosionSound: {
    cite: 'script:base/server/weapons/vulcangun.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/vulcan_g2_explosion.ogg'
  },
  VulcanGunFireSound: {
    cite: 'script:base/server/weapons/vulcangun.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/vulcan_g2_firing.ogg'
  },
  WallPistolExplosionSound: {
    cite: 'script:base/server/weapons/wallpistol.cs:11',
    description: 'AudioDefault3d',
    file: 'weapons/wallpistol_explosion.ogg'
  },
  WallPistolFireSound: {
    cite: 'script:base/server/weapons/wallpistol.cs:1',
    description: 'AudioClose3d',
    file: 'weapons/wallpistol_firing.ogg'
  }
} as const;

/** Reads an owned table entry by its content id. */
export const namedBlock = <T extends object>(
  blocks: T,
  name: string
): T[keyof T] | undefined =>
  Object.hasOwn(blocks, name) ? blocks[name as keyof T] : undefined;

/** Projectile::explode (bin:0x4b54a4) uses the water explosion only when that pointer is set. */
export const impactBlock = (id: string, underwater: boolean) => {
  const block = namedBlock(WEAPON_PROJECTILES, id);
  if (underwater && block?.underwaterExplosion)
    return block.underwaterExplosion;
  return block?.explosion ?? '';
};
