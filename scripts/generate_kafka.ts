import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { findFiles, readTextIfExists } from './utils/files.ts';
import { formatTypeScript, updateTopicModule } from './utils/typescript.ts';
import { validateTopicSchema } from './validate-topic-schema.ts';

const topicsDirectory = join(import.meta.dirname, '../src/app/api/kafka');
const schemaExtension = '.schema.json';

function importSpecifier(directory: string, path: string): string {
  const specifier = relative(directory, path).split(sep).join('/');
  return specifier.startsWith('../') ? specifier : `./${specifier}`;
}

export async function generateKafka(directory = topicsDirectory) {
  const files = await findFiles(directory, schemaExtension);
  if (files.length === 0) throw new Error(`No ${schemaExtension} files found in ${directory}.`);

  const topics = new Map<string, string>();
  const updates = new Map<string, string>();
  const registryPath = join(directory, 'registry.ts');
  for (const file of files) {
    const name = basename(file, schemaExtension);
    const path = join(dirname(file), `${name}.ts`);
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new Error(`${file}: topic name must be a TypeScript identifier.`);
    }
    if (path === registryPath) throw new Error(`${file}: registry.ts is reserved.`);
    if (topics.has(name)) throw new Error(`${file}: duplicate Kafka topic name ${name}.`);

    try {
      const schema: unknown = JSON.parse(await readFile(file, 'utf8'));
      validateTopicSchema(schema);
      const timestamp = schema.properties['timestampMs'];
      const hasTimestamp =
        typeof timestamp === 'object' &&
        (timestamp.type === 'integer' || timestamp.type === 'number');
      const defaults = hasTimestamp ? '{ timestampMs: () => Date.now() }' : '{}';
      const generated = await formatTypeScript(
        path,
        topicModule(
          name,
          JSON.stringify(schema, null, 2),
          defaults,
          importSpecifier(dirname(path), join(directory, 'define-topic.ts')),
        ),
      );
      const existing = await readTextIfExists(path);
      const content =
        existing === undefined
          ? generated
          : updateTopicModule(path, existing, generated, `${name}Definition`);
      if (content !== existing) updates.set(path, content);
      topics.set(name, importSpecifier(directory, path));
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
  }

  const registry = await formatTypeScript(registryPath, registryModule(topics));
  if (registry !== (await readTextIfExists(registryPath))) updates.set(registryPath, registry);

  // Validate every source and replacement before writing any generated modules.
  for (const [path, content] of updates) await writeFile(path, content, 'utf8');
  return { total: topics.size, updated: updates.size };
}

function topicModule(
  name: string,
  schema: string,
  defaults: string,
  coreSpecifier: string,
): string {
  return `import type * as z from 'zod';
import { defineTopic, type TopicInput } from ${JSON.stringify(coreSpecifier)};

export const ${name}Definition = defineTopic(
  ${schema},
  {
    factory: ${defaults},
  },
);

export type ${name}Record = z.output<typeof ${name}Definition.validator>;
export type ${name}Input = TopicInput<typeof ${name}Definition>;
`;
}

function registryModule(topics: ReadonlyMap<string, string>): string {
  const entries = [...topics].map(([name, path]) => ({ name, path, key: JSON.stringify(name) }));
  return `import * as z from 'zod';
${entries.map(({ name, path }) => `import { ${name}Definition } from ${JSON.stringify(path)};`).join('\n')}

export const registry = {
${entries.map(({ name, key }) => `  [${key}]: ${name}Definition,`).join('\n')}
} as const;

export const kafkaStepDataSchemas = [
${entries
  .map(
    ({ key }) => `  z.strictObject({
    topic: z.literal(${key}),
    payload: registry[${key}].inputValidator,
  }),`,
  )
  .join('\n')}
] as const;
`;
}

if (import.meta.main) {
  const { total, updated } = await generateKafka();
  console.log(`Generated ${total} topic module(s) and registry; ${updated} file(s) updated.`);
}
