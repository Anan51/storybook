import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { readPreviewTags } from './preview-tags.ts';

const fixtures = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../core-server/utils/__mockdata__/preview-tags'
);

const readFixture = (project: string, file = 'preview.ts') => {
  const path = join(fixtures, project, file);
  return readPreviewTags({ path, code: readFileSync(path, 'utf8') });
};

describe('readPreviewTags', () => {
  it.each([
    ['export default { tags: ["autodocs"] };', ['autodocs']],
    ['export const tags = ["autodocs"];', ['autodocs']],
    ['export default { parameters: {} }; export const tags = ["autodocs"];', ['autodocs']],
    [
      'export default { tags: ["from-default"] }; export const tags = ["from-named"];',
      ['from-default'],
    ],
    ['export default { tags: ["autodocs", "!test"] };', ['autodocs', '!test']],
    ['export default {};', []],
    ['export default { ...basePreview, parameters: {} };', []],
    ['export default definePreview(importedConfig);', []],
  ])('reads %s', (code, expected) => {
    expect(readPreviewTags({ path: 'preview.ts', code })).toEqual(expected);
  });

  it('reads named tags beside a re-exported definePreview({}) preview', () => {
    expect(readFixture('named-reexport')).toEqual(['autodocs', 'critical']);
  });

  it('lets re-exported default tags win over a named tags export', () => {
    expect(readFixture('default-reexport')).toEqual(['autodocs', 'from-default']);
  });

  it('reads tags from a re-exported definePreview default', () => {
    expect(readFixture('define-preview-default-tags')).toEqual(['from-default']);
  });

  it('lets re-exported definePreview default tags win over a named tags export', () => {
    expect(readFixture('define-preview-default-and-named')).toEqual(['from-default']);
  });

  it('reads tags from an aliased default re-export', () => {
    expect(readFixture('aliased-default')).toEqual(['critical']);
  });

  it('reads tags from an aliased named re-export', () => {
    expect(readFixture('aliased-tags')).toEqual(['critical']);
  });

  it('reads tags from preview.cts', () => {
    expect(readFixture('preview-cts', 'preview.cts')).toEqual(['autodocs', 'critical']);
  });

  it('ignores a computed property whose key is the identifier tags', () => {
    expect(
      readPreviewTags({
        path: 'preview.ts',
        code: "const tags = 'not-tags'; export default { [tags]: 'foo' };",
      })
    ).toEqual([]);
  });

  it.each([
    'const getTags = () => ["critical"]; export default { tags: getTags() };',
    'export default { tags: [1] };',
    'export default { tags: "autodocs" };',
  ])('throws when preview tags cannot be read from %s', (code) => {
    expect(() => readPreviewTags({ path: 'preview.ts', code })).toThrow(/preview\.ts/);
  });
});
