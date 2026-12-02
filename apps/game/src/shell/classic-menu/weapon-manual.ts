// spec: docs/specs/ui/classic-menu.md#control-layout
import { m } from '../../../__generated__/paraglide/messages.js';

/** Website FAQ §5.1 in both locales. PP and the sniper's dash are printed range qualifiers. */
const WEAPONS = {
  AssaultRifle: {
    attack: 30,
    description: m.weapon_manual_AssaultRifle,
    range: '25m',
    weight: 1
  },
  DualCannon: {
    attack: 50,
    description: m.weapon_manual_DualCannon,
    range: '20m PP',
    weight: 3
  },
  FlakCannon: {
    attack: 50,
    description: m.weapon_manual_FlakCannon,
    range: '60m',
    weight: 2
  },
  GrenadeLauncher: {
    attack: 50,
    description: m.weapon_manual_GrenadeLauncher,
    range: '15m',
    weight: 1
  },
  GuidedMissile: {
    attack: 50,
    description: m.weapon_manual_GuidedMissile,
    range: '20m',
    weight: 3
  },
  MachineGun: {
    attack: 10,
    description: m.weapon_manual_MachineGun,
    range: '1m PP',
    weight: 2
  },
  RocketLauncher: {
    attack: 10,
    description: m.weapon_manual_RocketLauncher,
    range: '10m PP',
    weight: 3
  },
  RollingGrenade: {
    attack: 50,
    description: m.weapon_manual_RollingGrenade,
    range: '15m',
    weight: 2
  },
  SingleCannon: {
    attack: 30,
    description: m.weapon_manual_SingleCannon,
    range: '20m',
    weight: 1
  },
  SniperRifle: {
    attack: 5,
    description: m.weapon_manual_SniperRifle,
    range: '-',
    weight: 2
  }
} as const;

/** Localizes the archived shop guide for a documented weapon class. */
export function weaponManual(className: string, locale: 'en' | 'pt-BR') {
  if (!Object.hasOwn(WEAPONS, className)) return undefined;
  const weapon = WEAPONS[className as keyof typeof WEAPONS];
  const stats = m.weapon_manual_stats(
    {
      attack: String(weapon.attack),
      range: weapon.range,
      weight: String(weapon.weight)
    },
    { locale }
  );
  return stats + '\n' + weapon.description({}, { locale });
}
