import { expect, test } from 'bun:test';
import { isSupportedClientVersion, minimumSupportedClientVersion } from './client-version.ts';

test('accepts the minimum release version with or without surrounding whitespace', () => {
  expect(isSupportedClientVersion(minimumSupportedClientVersion)).toBe(true);
  expect(isSupportedClientVersion(` \t${minimumSupportedClientVersion}\t `)).toBe(true);
});

test.each([
  ['a newer patch release', '0.1.1', true],
  ['a double digit minor version', '0.10.0', true],
  ['a newer major release with a lower minor component', '1.0.0', true],
  ['an older minor release with a higher patch component', '0.0.999', false],
] as const)('compares %s numerically (%s)', (_description, version, supported) => {
  expect(isSupportedClientVersion(version)).toBe(supported);
});

test.each([
  ['a missing value', null],
  ['a blank value', ' \t '],
  ['a tag prefix', 'v1.2.3'],
  ['a missing patch', '1.2'],
  ['an extra component', '1.2.3.4'],
  ['a leading zero in the major component', '01.2.3'],
  ['a leading zero in the minor component', '1.02.3'],
  ['a leading zero in the patch component', '1.2.03'],
  ['embedded whitespace', '1. 2.3'],
  ['a signed component', '1.2.-3'],
  ['a prerelease suffix', '1.2.3-rc.1'],
  ['build metadata', '1.2.3+build.1'],
  ['multiple header values', '1.2.3, 1.2.4'],
] as const)('rejects %s (%j)', (_description, version) => {
  expect(isSupportedClientVersion(version)).toBe(false);
});
