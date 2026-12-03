// spec: docs/specs/ui/classic-menu.md#onboarding
/** One frame of the same posed world_1 scene per starting experience, captured from the port without its HUD (T-549). */
export const onboardingArt = {
  classic: new URL('classic.webp', import.meta.url).href,
  modern: new URL('modern.webp', import.meta.url).href
} as const;
