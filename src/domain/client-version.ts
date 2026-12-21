/** The header every hivemind request uses to name the client release it is running. */
export const hivemindClientVersionHeader = 'hivemind-client-version';

/** The oldest hivemind release this service still accepts. */
export const minimumSupportedClientVersion = '0.1.0';

/** The public list a refused client reads to upgrade. */
export const hivemindCliCatalogPath = '/hivemind-cli/catalog';

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** True when value is a release version at or above the minimum this service accepts. */
export function isSupportedClientVersion(value: string | null): boolean {
  if (value === null) return false;

  const parsed = parseVersion(value.trim());
  const minimum = parseVersion(minimumSupportedClientVersion);

  if (parsed === null || minimum === null) return false;

  return compareVersion(parsed, minimum) >= 0;
}

function parseVersion(value: string): readonly [number, number, number] | null {
  const match = versionPattern.exec(value);

  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;

  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersion(
  left: readonly [number, number, number],
  right: readonly [number, number, number]
): number {
  for (let index = 0; index < 3; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);

    if (delta !== 0) return delta;
  }

  return 0;
}
