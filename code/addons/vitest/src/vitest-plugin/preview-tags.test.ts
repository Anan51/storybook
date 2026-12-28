import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { extractTagsFromPreview } from './index.ts';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '__mockdata__', 'preview-tags');

describe('extractTagsFromPreview', () => {
  it('reads named tags beside a re-exported preview', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'named-reexport'))).resolves.toEqual([
      'autodocs',
      'critical',
    ]);
  });

  it('lets default-export tags win over a named tags export', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'default-wins'))).resolves.toEqual([
      'from-default',
    ]);
  });

  it('reads tags from preview.cts', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'preview-cts'))).resolves.toEqual([
      'critical',
    ]);
  });

  it('returns no preview tags when the preview omits tags', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'no-preview-tags'))).resolves.toEqual([]);
  });

  it('keeps a preview tags negation such as !test', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'negation'))).resolves.toEqual(['!test']);
  });

  it('fails when preview tags cannot be resolved statically', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'unresolved'))).rejects.toThrow(
      /preview\.ts[\s\S]*getTags\(\)/
    );
  });

  it('fails when preview tags are not a static array of strings', async () => {
    await expect(extractTagsFromPreview(join(fixtures, 'invalid'))).rejects.toThrow(
      /preview\.ts[\s\S]*\[1\]/
    );
  });
});
