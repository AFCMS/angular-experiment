import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import * as core from 'zod/v4/core';
import { generateKafka } from './generate_kafka.ts';
import { generateKafkaJsonSchema } from './generate_kafka_json_schema.ts';

const nodeModules = fileURLToPath(new URL('../node_modules', import.meta.url));
const temporary: string[] = [];
const schema = {
  type: 'record',
  name: 'Event',
  fields: [
    { name: 'id', type: 'long' },
    { name: 'status', type: { type: 'enum', name: 'Status', symbols: ['NEW', 'DONE'] } },
    { name: 'note', type: ['null', 'string'], default: null },
    { name: 'timestamp', type: { type: 'long', logicalType: 'timestamp-millis' } },
  ],
};

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'kafka-topics-'));
  temporary.push(root);
  const defs = join(root, 'defs');
  await mkdir(defs);
  await writeFile(join(defs, 'MyTopic.json'), JSON.stringify(schema));
  return { root, defs };
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

test('generates only from JSON schemas recursively with real validators and literal payload types', async () => {
  const { root, defs } = await fixture();
  await mkdir(join(defs, 'nested'));
  await writeFile(
    join(defs, 'nested', 'AnotherTopic.json'),
    JSON.stringify({
      type: 'record',
      name: 'Another',
      fields: [{ name: 'enabled', type: 'boolean' }],
    }),
  );
  await writeFile(join(defs, 'notes.txt'), 'Not a schema');
  await writeFile(join(defs, 'Ignored.avsc'), 'Not a schema, even with an .avsc extension');
  assert.deepEqual(await generateKafka(defs), { total: 2, updated: 3 });
  await assert.rejects(stat(join(defs, 'Ignored.ts')), { code: 'ENOENT' });
  // A temp package resolves the same dependencies as the real generated application modules.
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  await symlink(nodeModules, join(root, 'node_modules'), 'junction');
  const generated = await import(pathToFileURL(join(defs, 'MyTopic.ts')).href);
  assert.deepEqual(generated.MyTopicGeneratedParameters, {});
  const value = { id: 9223372036854775807n, status: 'DONE', note: null, timestamp: 123n };
  assert.deepEqual(core.parse(generated.MyTopicSchema, value), value);
  assert.equal(
    core.safeParse(generated.MyTopicSchema, { ...value, status: 'INVALID' }).success,
    false,
  );
  const another = await import(pathToFileURL(join(defs, 'nested', 'AnotherTopic.ts')).href);
  assert.deepEqual(core.parse(another.AnotherTopicSchema, { enabled: true }), { enabled: true });
  assert.deepEqual(another.AnotherTopicGeneratedParameters, {});

  const typecheck = join(root, 'typecheck.ts');
  await writeFile(
    typecheck,
    `import type { MyTopic } from './defs/MyTopic.js';
import { registry } from './defs/registry.js';
import type { output } from 'zod/v4/core';
const good: MyTopic = { id: 1n, status: 'NEW', note: null, timestamp: 0n };
const registered: output<typeof registry.MyTopic> = good;
const nested: output<typeof registry.AnotherTopic> = { enabled: true };
// @ts-expect-error Registry keys must retain the topic names.
registry.Missing;
// @ts-expect-error Registry schemas must retain their inferred field types.
const invalidRegistered: output<typeof registry.MyTopic> = { id: 1, status: 'NEW', note: null, timestamp: 0n };
// @ts-expect-error Enum symbols must remain literal, not widen to string or unknown.
const badStatus: MyTopic = { id: 1n, status: 'INVALID', note: null, timestamp: 0n };
// @ts-expect-error Nullable fields must remain required.
const missing: MyTopic = { id: 1n, status: 'NEW', timestamp: 0n };
// @ts-expect-error Long values must remain bigint.
const badId: MyTopic = { id: 1, status: 'NEW', note: null, timestamp: 0n };
`,
  );
  const program = ts.createProgram([typecheck], {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    outDir: join(root, 'compiled'),
    rewriteRelativeImportExtensions: true,
    skipLibCheck: true,
    types: [],
  });
  assert.deepEqual(
    ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    [],
  );
  assert.equal(program.emit().emitSkipped, false);
  const { registry } = await import(
    pathToFileURL(join(root, 'compiled', 'defs', 'registry.js')).href
  );
  assert.deepEqual(Object.keys(registry).sort(), ['AnotherTopic', 'MyTopic']);
  assert.deepEqual(core.parse(registry.MyTopic, value), value);
  assert.deepEqual(core.parse(registry.AnotherTopic, { enabled: true }), { enabled: true });
});

test('exports one standalone JSON Schema per topic from the generated TypeScript registry', async () => {
  const { root, defs } = await fixture();
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  await symlink(nodeModules, join(root, 'node_modules'), 'junction');
  await writeFile(
    join(defs, 'NumericTopic.json'),
    JSON.stringify({
      type: 'record',
      name: 'Numbers',
      fields: [
        { name: 'ratio', type: 'float' },
        { name: 'score', type: { type: 'double' } },
        { name: 'data', type: 'bytes' },
      ],
    }),
  );
  await generateKafka(defs);
  const { registry } = await import(pathToFileURL(join(defs, 'registry.ts')).href);
  const topics = generateKafkaJsonSchema(registry);

  assert.deepEqual(
    topics.map(({ topic, schema }) => [topic, schema['$schema'], schema['properties']]),
    [
      [
        'MyTopic',
        'https://json-schema.org/draft/2020-12/schema',
        {
          id: { type: 'integer' },
          status: { type: 'string', enum: ['NEW', 'DONE'] },
          note: { type: ['null', 'string'] },
          timestamp: { type: 'integer' },
        },
      ],
      [
        'NumericTopic',
        'https://json-schema.org/draft/2020-12/schema',
        { ratio: { type: 'number' }, score: { type: 'number' }, data: {} },
      ],
    ],
  );
});

test('generated parameters check field names, factory types, and return values', async () => {
  const { root, defs } = await fixture();
  await generateKafka(defs);
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  await symlink(nodeModules, join(root, 'node_modules'), 'junction');
  const original = await readFile(join(defs, 'MyTopic.ts'), 'utf8');
  const cases = [
    ['Valid', "{ timestamp: () => 123n, status: () => 'DONE', note: () => null }", undefined],
    ['UnknownField', '{ missing: () => 123n }', /missing.*does not exist/],
    ['WrongReturn', '{ timestamp: () => 123 }', /number.*not assignable.*bigint/],
    ['NotAFactory', '{ timestamp: 123n }', /bigint.*not assignable.*=> bigint/],
    ['InvalidEnum', "{ status: () => 'INVALID' }", /INVALID.*not assignable/],
  ] as const;
  const paths: string[] = [];
  for (const [name, parameters] of cases) {
    const path = join(defs, `${name}.ts`);
    paths.push(path);
    await writeFile(
      path,
      original.replace(
        'MyTopicGeneratedParameters = {}',
        `MyTopicGeneratedParameters = ${parameters}`,
      ),
    );
  }
  const typecheck = join(root, 'typecheck.ts');
  await writeFile(
    typecheck,
    `import { MyTopicGeneratedParameters } from './defs/Valid.js';
const generatedField: keyof typeof MyTopicGeneratedParameters = 'timestamp';
// @ts-expect-error Only configured factories are generated; the map must not widen to all keys.
const staticField: keyof typeof MyTopicGeneratedParameters = 'id';
`,
  );
  const program = ts.createProgram([...paths, typecheck], {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.deepEqual(
    diagnostics.filter((diagnostic) => diagnostic.file?.fileName === typecheck),
    [],
  );
  assert.ok(diagnostics.every((diagnostic) => paths.includes(diagnostic.file?.fileName ?? '')));
  for (const [index, [, , expected]] of cases.entries()) {
    const messages = diagnostics
      .filter((diagnostic) => diagnostic.file?.fileName === paths[index])
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    if (expected) assert.match(messages.join('\n'), expected);
    else assert.deepEqual(messages, []);
  }
});

test('generates beside sources and leaves unchanged output untouched', async () => {
  const { defs } = await fixture();
  assert.deepEqual(await generateKafka(defs), { total: 1, updated: 2 });
  const path = join(defs, 'MyTopic.ts');
  const registryPath = join(defs, 'registry.ts');
  const before = await stat(path);
  const registryBefore = await stat(registryPath);
  assert.deepEqual(await generateKafka(defs), { total: 1, updated: 0 });
  assert.equal((await stat(path)).mtimeMs, before.mtimeMs);
  assert.equal((await stat(registryPath)).mtimeMs, registryBefore.mtimeMs);
});

test('regenerates missing or edited registries and removes entries for deleted schemas', async () => {
  const { defs } = await fixture();
  await writeFile(join(defs, 'OtherTopic.json'), JSON.stringify(schema));
  await generateKafka(defs);
  const path = join(defs, 'registry.ts');
  const original = await readFile(path, 'utf8');
  assert.match(original, /OtherTopic: OtherTopicSchema/);
  for (const content of [undefined, '// Edited registry\n']) {
    if (content === undefined) await rm(path);
    else await writeFile(path, content);
    assert.deepEqual(await generateKafka(defs), { total: 2, updated: 1 });
    assert.equal(await readFile(path, 'utf8'), original);
  }
  await rm(join(defs, 'OtherTopic.json'));
  assert.deepEqual(await generateKafka(defs), { total: 1, updated: 1 });
  const updated = await readFile(path, 'utf8');
  assert.doesNotMatch(updated, /OtherTopic/);
  assert.match(updated, /MyTopic: MyTopicSchema/);
  // A removed topic's handwritten module is retained; it is just excluded from the registry.
  await stat(join(defs, 'OtherTopic.ts'));
});

test('rejects duplicate topic names and a topic that would overwrite the registry', async () => {
  const { defs } = await fixture();
  await generateKafka(defs);
  const original = await readFile(join(defs, 'registry.ts'), 'utf8');
  await mkdir(join(defs, 'nested'));
  await writeFile(join(defs, 'nested', 'MyTopic.json'), JSON.stringify(schema));
  await assert.rejects(generateKafka(defs), /duplicate topic name MyTopic/);
  await assert.rejects(stat(join(defs, 'nested', 'MyTopic.ts')), { code: 'ENOENT' });
  assert.equal(await readFile(join(defs, 'registry.ts'), 'utf8'), original);
  await rm(join(defs, 'nested', 'MyTopic.json'));
  await writeFile(join(defs, 'registry.json'), JSON.stringify(schema));
  await assert.rejects(generateKafka(defs), /registry.ts is reserved/);
  assert.equal(await readFile(join(defs, 'registry.ts'), 'utf8'), original);
});

test('refreshes only the schema declaration and preserves hand-edited factories and helpers', async () => {
  const { defs } = await fixture();
  await generateKafka(defs);
  const path = join(defs, 'MyTopic.ts');
  const generated = await readFile(path, 'utf8');
  const prefix = "// Custom header\nimport type { UUID } from 'node:crypto';\n\n";
  const custom = generated.replace(
    'MyTopicGeneratedParameters = {}',
    'MyTopicGeneratedParameters = { timestamp: nextTimestamp }',
  );
  // Deliberately preserve custom whitespace, comments, and helpers without formatting them.
  const suffix =
    '\n// MyTopicAvro = do not replace this comment\nfunction nextTimestamp() {return 456n;}\n';
  const handEdited = prefix + custom + suffix;
  await writeFile(path, handEdited);
  assert.deepEqual(await generateKafka(defs), { total: 1, updated: 0 });
  assert.equal(await readFile(path, 'utf8'), handEdited);

  await writeFile(
    join(defs, 'MyTopic.json'),
    JSON.stringify({
      ...schema,
      doc: 'Updated schema',
      fields: [...schema.fields, { name: 'enabled', type: 'boolean' }],
    }),
  );
  assert.deepEqual(await generateKafka(defs), { total: 1, updated: 1 });
  const updated = await readFile(path, 'utf8');
  const schemaStart = handEdited.indexOf('export const MyTopicAvro');
  assert.equal(updated.slice(0, schemaStart), handEdited.slice(0, schemaStart));
  assert.equal(
    updated.slice(updated.indexOf('export const MyTopicSchema')),
    handEdited.slice(handEdited.indexOf('export const MyTopicSchema')),
  );
  assert.match(updated, /Updated schema/);
  assert.match(updated, /enabled/);
});

test('updates legacy modules without adding or replacing handwritten sections', async () => {
  const { defs } = await fixture();
  await generateKafka(defs);
  const path = join(defs, 'MyTopic.ts');
  const generated = await readFile(path, 'utf8');
  const legacy = generated.slice(0, generated.indexOf('// Edit these factories'));
  await writeFile(path, legacy);
  await writeFile(join(defs, 'MyTopic.json'), JSON.stringify({ ...schema, doc: 'Legacy update' }));
  await generateKafka(defs);
  const updated = await readFile(path, 'utf8');
  assert.match(updated, /Legacy update/);
  assert.doesNotMatch(updated, /GeneratedParameters/);
});

test('refuses unrecognized or ambiguous existing modules before changing any output', async () => {
  const { defs } = await fixture();
  await generateKafka(defs);
  const path = join(defs, 'MyTopic.ts');
  const original = await readFile(path, 'utf8');
  await writeFile(join(defs, 'MyTopic.json'), JSON.stringify({ ...schema, doc: 'Not written' }));
  await writeFile(join(defs, 'ZOther.json'), JSON.stringify(schema));
  const other = join(defs, 'ZOther.ts');
  for (const custom of [
    '// Handwritten file without an Avro declaration\n',
    'export const ZOtherAvro = {}, helper = () => 1;\n',
    'export const ZOtherAvro = {};\nexport const ZOtherAvro = {};\n',
  ]) {
    await writeFile(other, custom);
    await assert.rejects(generateKafka(defs), /ZOther.ts.*refusing to overwrite/);
    assert.equal(await readFile(other, 'utf8'), custom);
    assert.equal(await readFile(path, 'utf8'), original);
  }
});

for (const [name, content] of [
  ['malformed JSON', '{'],
  ['invalid Avro', JSON.stringify({ ...schema, fields: [...schema.fields, schema.fields[0]] })],
]) {
  test(`rejects ${name} before changing any output`, async () => {
    const { defs } = await fixture();
    await generateKafka(defs);
    const path = join(defs, 'MyTopic.ts');
    const original = await readFile(path, 'utf8');
    await writeFile(
      join(defs, 'MyTopic.json'),
      JSON.stringify({ ...schema, doc: 'Should not be written' }),
    );
    await writeFile(join(defs, 'ZBroken.json'), content);
    await assert.rejects(generateKafka(defs), /ZBroken\.json/);
    assert.equal(await readFile(path, 'utf8'), original);
    await assert.rejects(stat(join(defs, 'ZBroken.ts')), { code: 'ENOENT' });
  });
}

test('rejects invalid export names', async () => {
  const { defs } = await fixture();
  await writeFile(join(defs, 'bad-name.json'), JSON.stringify(schema));
  await assert.rejects(generateKafka(defs), /TypeScript identifier/);
});

test('rejects an empty source directory instead of silently succeeding', async () => {
  const { defs } = await fixture();
  await rm(join(defs, 'MyTopic.json'));
  await assert.rejects(generateKafka(defs), /No \.json schemas/);
});
