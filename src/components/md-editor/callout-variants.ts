export const CALLOUT_VARIANTS = [
  "note",
  "tip",
  "important",
  "warning",
  "caution",
] as const;

export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

export function isCalloutVariant(value: string): value is CalloutVariant {
  return (CALLOUT_VARIANTS as readonly string[]).includes(value);
}
