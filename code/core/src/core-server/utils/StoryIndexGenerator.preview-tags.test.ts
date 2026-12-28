import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { normalizeStoriesEntry } from 'storybook/internal/common';
import { vitestTransform } from 'storybook/internal/csf-tools';

import { Tag } from '../../shared/constants/tags.ts';
import { csfIndexer } from '../presets/common-preset.ts';
import { StoryIndexGenerator } from './StoryIndexGenerator.ts';

const previewTagsDir = join(__dirname, '__mockdata__', 'preview-tags');

const projectOptions = (project: string) => {
  const projectDir = join(previewTagsDir, project);
  return {
    configDir: projectDir,
    workingDir: projectDir,
    indexers: [csfIndexer],
    docs: { defaultName: 'Docs' },
  };
};

async function indexProject(project: string) {
  const options = projectOptions(project);
  const generator = new StoryIndexGenerator(
    [normalizeStoriesEntry('./Button.stories.ts', options)],
    options
  );
  await generator.initialize();
  return generator.getIndex();
}

describe('preview tags in the story index', () => {
  it('indexes Docs and story tags from named tags beside a re-exported preview', async () => {
    const index = await indexProject('named-reexport');

    expect(index.entries['button--docs']).toMatchObject({
      type: 'docs',
      tags: expect.arrayContaining([Tag.AUTODOCS, 'critical']),
    });
    expect(index.entries['button--primary'].tags).toEqual(
      expect.arrayContaining([Tag.DEV, Tag.TEST, Tag.MANIFEST, Tag.AUTODOCS, 'critical'])
    );
  });

  it('lets re-exported default tags win over a named tags export', async () => {
    const index = await indexProject('default-reexport');

    expect(index.entries['button--primary'].tags).toEqual(
      expect.arrayContaining(['from-default', Tag.AUTODOCS])
    );
    expect(index.entries['button--primary'].tags).not.toContain('from-named');
    expect(index.entries['button--docs']).toMatchObject({ type: 'docs' });
  });

  it('discovers preview.cts and applies its tags to stories and Docs', async () => {
    const options = projectOptions('preview-cts');
    const generator = new StoryIndexGenerator(
      [normalizeStoriesEntry('./Button.stories.ts', options)],
      options
    );

    await expect(generator.getPreviewFile()).resolves.toMatchObject({
      path: join(options.configDir, 'preview.cts'),
    });

    await generator.initialize();
    const index = await generator.getIndex();
    expect(index.entries['button--docs']).toMatchObject({ type: 'docs' });
    expect(index.entries['button--primary'].tags).toEqual(
      expect.arrayContaining([Tag.AUTODOCS, 'critical'])
    );
  });

  it('fails indexing when preview tags cannot be resolved statically', async () => {
    const options = projectOptions('unresolved');
    const generator = new StoryIndexGenerator(
      [normalizeStoriesEntry('./Button.stories.ts', options)],
      options
    );

    await expect(generator.initialize()).rejects.toThrow(/preview\.ts[\s\S]*getTags\(\)/);
  });

  it('applies a preview tags negation such as !test', async () => {
    const index = await indexProject('negation');

    expect(index.entries['button--primary'].tags).not.toContain(Tag.TEST);
    expect(index.entries['button--primary'].tags).toEqual(
      expect.arrayContaining([Tag.DEV, Tag.MANIFEST])
    );
  });

  it('keeps default story tags when the preview omits tags', async () => {
    const index = await indexProject('no-preview-tags');

    expect(index.entries['button--docs']).toBeUndefined();
    expect(index.entries['button--primary'].tags).toEqual([Tag.DEV, Tag.TEST, Tag.MANIFEST]);
  });
});

describe('preview tags in generated Vitest tests', () => {
  const storyCode = `
    export default { title: 'Button' };
    export const Primary = {};
  `;

  it('generates a test when named re-exported preview tags match the include filter', async () => {
    const previewPath = join(previewTagsDir, 'named-reexport', 'preview.ts');
    const generator = new StoryIndexGenerator([], projectOptions('named-reexport'));
    const previewTags = generator.getProjectTags({
      path: previewPath,
      code: await readFile(previewPath, 'utf8'),
    });

    const result = await vitestTransform({
      code: storyCode,
      fileName: 'Button.stories.ts',
      configDir: join(previewTagsDir, 'named-reexport'),
      stories: ['./Button.stories.ts'],
      tagsFilter: { include: ['critical'], exclude: [], skip: [] },
      previewLevelTags: previewTags,
    });

    expect(result.code).toContain('_test(');
    expect(result.code).not.toContain('No valid tests found');
  });

  it('still skips when readable preview tags match no stories', async () => {
    const result = await vitestTransform({
      code: storyCode,
      fileName: 'Button.stories.ts',
      configDir: join(previewTagsDir, 'no-preview-tags'),
      stories: ['./Button.stories.ts'],
      tagsFilter: { include: ['critical'], exclude: [], skip: [] },
      previewLevelTags: [Tag.DEV, Tag.TEST, Tag.MANIFEST],
    });

    expect(result.code).toContain('No valid tests found');
  });
});
