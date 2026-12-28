import { readFileSync } from 'node:fs';

import { type ConfigFile, loadConfig } from '../../csf-tools/ConfigFile.ts';
import { textOf } from '../../csf-tools/estree/ast.ts';
import { UNRESOLVED, readValue } from '../../csf-tools/estree/values.ts';
import { findVarInitialization } from '../../csf-tools/findVarInitialization.ts';
import { parseReferenceModule } from '../../csf-tools/story-shape/reference-context.ts';
import { storybookConfigExtensions } from '../../shared/constants/extensions.ts';
import { StorybookError } from '../../storybook-error.ts';
import { type ExportReader, followExport } from './follow-export.ts';
import { createModuleResolver } from './module-resolver.ts';

type TagsRead =
  | { kind: 'missing' }
  | { kind: 'value'; tags: string[] }
  | { kind: 'unreadable'; filePath: string; expression: string };

export class PreviewTagsError extends StorybookError {
  constructor(public data: { filePath: string; expression: string; reason: string }) {
    super({
      name: 'PreviewTagsError',
      category: 'CORE-COMMON',
      code: 39,
      message: `Storybook could not read preview tags from ${data.filePath}: ${data.reason} (${data.expression}). Tags must be a static array of strings, for example tags: ['autodocs'].`,
    });
  }
}

const previewResolver = createModuleResolver({
  extensions: [...storybookConfigExtensions],
  extensionAlias: {
    '.js': ['.ts', '.tsx', '.js'],
    '.jsx': ['.tsx', '.jsx'],
    '.mjs': ['.mts', '.mjs'],
    '.cjs': ['.cts', '.cjs'],
  },
  mainFields: ['module', 'main'],
});

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((tag) => typeof tag === 'string');

const fail = (filePath: string, expression: string, reason: string): never => {
  throw new PreviewTagsError({ filePath, expression, reason });
};

const evaluateTags = (
  filePath: string,
  config: ConfigFile,
  node: Parameters<typeof textOf>[0]
): string[] => {
  const value = readValue(config.editor.scopes, node);
  const expression = textOf(node);
  if (isStringArray(value)) {
    return value;
  }
  return fail(
    filePath,
    expression,
    value === UNRESOLVED
      ? 'the tags expression cannot be evaluated statically'
      : 'preview tags must be a static array of strings'
  );
};

const createReader = (sources: Map<string, string>): ExportReader => ({
  resolver: previewResolver,
  readModule: (filePath) => {
    const cached = sources.get(filePath);
    if (cached !== undefined) {
      return parseReferenceModule(filePath, cached);
    }
    try {
      const code = readFileSync(filePath, 'utf8');
      sources.set(filePath, code);
      return parseReferenceModule(filePath, code);
    } catch {
      return undefined;
    }
  },
});

const defaultTagsOf = (
  reader: ExportReader,
  sources: Map<string, string>,
  filePath: string,
  seen: Set<string>
): TagsRead => {
  const key = `${filePath}#default`;
  if (seen.has(key)) {
    return { kind: 'missing' };
  }
  seen.add(key);

  const origin = followExport(reader, filePath, 'default');
  if (!origin || origin.kind === 'namespace') {
    return { kind: 'unreadable', filePath, expression: 'default' };
  }
  if (origin.kind === 'missing') {
    return { kind: 'missing' };
  }
  if (origin.filePath !== filePath) {
    return defaultTagsOf(reader, sources, origin.filePath, seen);
  }

  const code = sources.get(filePath);
  if (code === undefined) {
    return { kind: 'unreadable', filePath, expression: 'default' };
  }

  const config = loadConfig(code, filePath).parse();
  if (!config.node) {
    return config.hasDefaultExport
      ? { kind: 'unreadable', filePath, expression: 'default' }
      : { kind: 'missing' };
  }

  const tagsField = config.node.properties.find(
    (property) =>
      property.type === 'Property' &&
      ((property.key.type === 'Identifier' && property.key.name === 'tags') ||
        (property.key.type === 'Literal' && property.key.value === 'tags'))
  );
  if (!tagsField || tagsField.type !== 'Property') {
    return { kind: 'missing' };
  }

  return { kind: 'value', tags: evaluateTags(filePath, config, tagsField.value) };
};

const namedTagsOf = (
  reader: ExportReader,
  sources: Map<string, string>,
  filePath: string,
  seen: Set<string>
): TagsRead => {
  const key = `${filePath}#tags`;
  if (seen.has(key)) {
    return { kind: 'missing' };
  }
  seen.add(key);

  const origin = followExport(reader, filePath, 'tags');
  if (!origin || origin.kind === 'namespace') {
    return { kind: 'unreadable', filePath, expression: 'tags' };
  }
  if (origin.kind === 'missing') {
    return { kind: 'missing' };
  }
  if (origin.filePath !== filePath) {
    return namedTagsOf(reader, sources, origin.filePath, seen);
  }

  const code = sources.get(filePath);
  if (code === undefined) {
    return { kind: 'unreadable', filePath, expression: origin.localName };
  }

  const config = loadConfig(code, filePath).parse();
  const initializer = findVarInitialization(origin.localName, config.program);
  if (!initializer) {
    return { kind: 'unreadable', filePath, expression: origin.localName };
  }
  return { kind: 'value', tags: evaluateTags(filePath, config, initializer) };
};

const resolveTags = (result: TagsRead) => {
  switch (result.kind) {
    case 'unreadable':
      return fail(
        result.filePath,
        result.expression,
        'the tags expression cannot be evaluated statically'
      );
    case 'value':
      return result.tags;
    case 'missing':
      return undefined;
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};

export const readPreviewTags = ({ path, code }: { path: string; code: string }): string[] => {
  const sources = new Map<string, string>([[path, code]]);
  const reader = createReader(sources);

  const defaultTags = defaultTagsOf(reader, sources, path, new Set());
  if (defaultTags.kind === 'value') {
    return defaultTags.tags;
  }

  const namedTags = namedTagsOf(reader, sources, path, new Set());
  if (defaultTags.kind === 'unreadable') {
    if (namedTags.kind !== 'missing') {
      fail(
        defaultTags.filePath,
        defaultTags.expression,
        'the default export tags cannot be evaluated statically'
      );
    }
    return [];
  }

  return resolveTags(namedTags) ?? [];
};
