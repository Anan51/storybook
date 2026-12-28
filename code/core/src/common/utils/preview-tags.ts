import { readFileSync } from 'node:fs';

import { PreviewTagsError } from 'storybook/internal/server-errors';

import { type ConfigFile, loadConfig } from '../../csf-tools/ConfigFile.ts';
import { type Node, textOf, unwrapExpression } from '../../csf-tools/estree/ast.ts';
import { UNRESOLVED, readValue } from '../../csf-tools/estree/values.ts';
import { findVarInitialization } from '../../csf-tools/findVarInitialization.ts';
import { parseReferenceModule } from '../../csf-tools/story-shape/reference-context.ts';
import { storybookConfigExtensions } from '../../shared/constants/extensions.ts';
import { type ExportReader, followExport } from './follow-export.ts';
import { createModuleResolver } from './module-resolver.ts';

type TagsRead =
  | { kind: 'missing' }
  | { kind: 'value'; tags: string[] }
  | { kind: 'unreadable'; filePath: string; expression: string };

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

const sourceOf = (sources: Map<string, string>, filePath: string) => {
  const cached = sources.get(filePath);
  if (cached !== undefined) {
    return cached;
  }
  const code = readFileSync(filePath, 'utf8');
  sources.set(filePath, code);
  return code;
};

const configObjectOf = (node: Node | null | undefined) => {
  let value = unwrapExpression(node ?? undefined);
  const seen = new Set<Node>();
  while (value?.type === 'CallExpression' && !seen.has(value)) {
    seen.add(value);
    const argument = unwrapExpression(value.arguments[0]);
    if (argument?.type === 'ObjectExpression') {
      return argument;
    }
    if (value.callee.type === 'MemberExpression' && value.callee.object.type === 'CallExpression') {
      value = value.callee.object;
    } else {
      break;
    }
  }
  return value?.type === 'ObjectExpression' ? value : undefined;
};

const tagsFieldOf = (object: NonNullable<ReturnType<typeof configObjectOf>>) =>
  object.properties.find(
    (property) =>
      property.type === 'Property' &&
      !property.computed &&
      ((property.key.type === 'Identifier' && property.key.name === 'tags') ||
        (property.key.type === 'Literal' && property.key.value === 'tags'))
  );

const defaultObjectOf = (config: ConfigFile, localName: string) => {
  if (localName !== 'default') {
    return configObjectOf(findVarInitialization(localName, config.program));
  }
  const declaration = config.program.body.find(
    (statement) => statement.type === 'ExportDefaultDeclaration'
  );
  return declaration?.type === 'ExportDefaultDeclaration'
    ? configObjectOf(declaration.declaration)
    : undefined;
};

const defaultTagsOf = (reader: ExportReader, sources: Map<string, string>, filePath: string) => {
  const origin = followExport(reader, filePath, 'default');
  if (!origin || origin.kind === 'namespace') {
    return { kind: 'unreadable', filePath, expression: 'default' } satisfies TagsRead;
  }
  if (origin.kind === 'missing') {
    return { kind: 'missing' } satisfies TagsRead;
  }

  const code = sourceOf(sources, origin.filePath);
  const config = loadConfig(code, origin.filePath).parse();
  const object = defaultObjectOf(config, origin.localName);
  if (!object) {
    return {
      kind: 'unreadable',
      filePath: origin.filePath,
      expression: origin.localName,
    } satisfies TagsRead;
  }

  const tagsField = tagsFieldOf(object);
  if (!tagsField || tagsField.type !== 'Property') {
    return { kind: 'missing' } satisfies TagsRead;
  }

  return {
    kind: 'value',
    tags: evaluateTags(origin.filePath, config, tagsField.value),
  } satisfies TagsRead;
};

const namedTagsOf = (reader: ExportReader, sources: Map<string, string>, filePath: string) => {
  const origin = followExport(reader, filePath, 'tags');
  if (!origin || origin.kind === 'namespace') {
    return { kind: 'unreadable', filePath, expression: 'tags' } satisfies TagsRead;
  }
  if (origin.kind === 'missing') {
    return { kind: 'missing' } satisfies TagsRead;
  }

  const code = sourceOf(sources, origin.filePath);
  const config = loadConfig(code, origin.filePath).parse();
  const initializer = findVarInitialization(origin.localName, config.program);
  if (!initializer) {
    return {
      kind: 'unreadable',
      filePath: origin.filePath,
      expression: origin.localName,
    } satisfies TagsRead;
  }
  return {
    kind: 'value',
    tags: evaluateTags(origin.filePath, config, initializer),
  } satisfies TagsRead;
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

  const defaultTags = defaultTagsOf(reader, sources, path);
  if (defaultTags.kind === 'value') {
    return defaultTags.tags;
  }

  const namedTags = namedTagsOf(reader, sources, path);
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
