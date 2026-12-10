import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as z from 'zod';
import { MyTestTopicDefinition } from '../src/app/api/kafka/MyTestTopic.ts';
import { MyTestTopic2Definition } from '../src/app/api/kafka/MyTestTopic2.ts';
import { ScenarioSchema } from '../src/app/api/scenario/core.ts';
import { generateKafka } from './generate_kafka.ts';
import { compileTopicSchema } from './json-schema-to-zod.ts';

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  properties: { key: { type: 'string' }, timestampMs: { type: 'integer', minimum: 0 } },
  required: ['key', 'timestampMs'],
};

test('emits native integers and singleton literals like the Zod importer', () => {
  const { validator } = compileTopicSchema({
    ...schema,
    properties: {
      ...schema.properties,
      count: { type: 'integer' },
      status: { type: 'string', enum: ['READY'] },
    },
  });
  assert.match(validator, /"count": z\.int\(\)/);
  assert.match(validator, /"timestampMs": z\.int\(\)\.min\(0\)/);
  assert.match(validator, /"status": z\.literal\("READY"\)/);
});

test('generated sample validators export the same schemas as the Zod importer', async () => {
  const topics = {
    MyTestTopic: MyTestTopicDefinition.validator,
    MyTestTopic2: MyTestTopic2Definition.validator,
  };
  for (const [topic, validator] of Object.entries(topics)) {
    const url = new URL(`../src/app/api/kafka/${topic}.schema.json`, import.meta.url);
    const upstream = z.fromJSONSchema(JSON.parse(await readFile(url, 'utf8')));
    assert.deepEqual(z.toJSONSchema(validator), z.toJSONSchema(upstream));
  }
});

test('regenerates topic validators without overwriting handwritten factories', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kafka-codegen-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'nested'));
  const source = join(directory, 'nested', 'Orders.schema.json');
  const output = join(directory, 'nested', 'Orders.ts');
  const withoutTimestamp = {
    ...schema,
    properties: { key: schema.properties.key },
    required: ['key'],
  };
  await writeFile(source, JSON.stringify(withoutTimestamp));
  await writeFile(join(directory, 'ignored.json'), '{}');

  assert.deepEqual(await generateKafka(directory), { total: 1, updated: 2 });
  const empty = await readFile(output, 'utf8');
  assert.match(empty, /defineTopic\(\s*z\./);
  assert.match(empty, /factory: \{\}/);
  assert.match(empty, /from ['"]\.\.\/define-topic\.ts['"]/);

  await writeFile(source, JSON.stringify(schema));
  assert.deepEqual(await generateKafka(directory), { total: 1, updated: 1 });
  const generated = await readFile(output, 'utf8');
  assert.match(generated, /factory: \{\s*timestampMs: \(\) => Date\.now\(\)/);
  assert.doesNotMatch(generated, /\.\.\./);
  assert.doesNotMatch(generated, /^\s*\/\//m);
  assert.doesNotMatch(await readFile(join(directory, 'registry.ts'), 'utf8'), /^\s*\/\//m);

  await writeFile(source, JSON.stringify(withoutTimestamp));
  assert.deepEqual(await generateKafka(directory), { total: 1, updated: 1 });
  const removed = await readFile(output, 'utf8');
  assert.doesNotMatch(removed, /timestampMs: z/);
  assert.match(removed, /factory: \{\s*timestampMs: \(\) => Date\.now\(\)/);

  const custom = generated.replace(
    'factory: { timestampMs: () => Date.now() }',
    'factory: {\n    // Fixed key for an integration environment.\n    key: () => "order-test",\n  }',
  );
  await writeFile(output, custom);
  await writeFile(source, JSON.stringify({ ...schema, title: 'Order event' }));

  assert.deepEqual(await generateKafka(directory), { total: 1, updated: 1 });
  const updated = await readFile(output, 'utf8');
  const userBlock = 'factory: {';
  assert.equal(updated.slice(updated.indexOf(userBlock)), custom.slice(custom.indexOf(userBlock)));
  assert.doesNotMatch(updated, /Date\.now/);
  assert.match(updated, /title: ['"]Order event['"]/);
  assert.deepEqual(await generateKafka(directory), { total: 1, updated: 0 });

  await writeFile(source, JSON.stringify({ ...schema, title: 'Do not write yet' }));
  const unsupported = {
    ...schema,
    properties: { key: { type: 'string', pattern: '^ORD' } },
    required: ['key'],
  };
  await writeFile(
    join(directory, 'nested', 'Unsupported.schema.json'),
    JSON.stringify(unsupported),
  );
  await assert.rejects(
    generateKafka(directory),
    /Unsupported\.schema\.json:.*unsupported.*"pattern"/,
  );
  assert.equal(await readFile(output, 'utf8'), updated);
});

test('scenario validation uses the topic input schemas and exports the same contract', async () => {
  const order = {
    type: 'kafka',
    data: {
      topic: 'MyTestTopic',
      payload: { key: 'order-1', value: { status: 'CREATED', expedited: false } },
    },
  };
  const inventory = {
    type: 'kafka',
    data: {
      topic: 'MyTestTopic2',
      payload: { key: 'sku-1', value: { availability: 'BACKORDER', sellable: false, quantity: 0 } },
    },
  };
  const valid = {
    name: 'Test scenario',
    steps: [order, { type: 'delay', duration: 250 }, inventory],
  };
  assert.deepEqual(ScenarioSchema.parse(valid), valid);

  for (const invalid of [
    { ...order, data: { ...order.data, topic: 'MyTestTopic2' } },
    { ...order, data: { ...order.data, payload: { ...order.data.payload, timestampMs: 123 } } },
    {
      ...inventory,
      data: { ...inventory.data, payload: { key: 'sku-1', value: { sellable: true } } },
    },
  ]) {
    assert.equal(
      ScenarioSchema.safeParse({ name: 'Invalid scenario', steps: [invalid] }).success,
      false,
    );
  }

  const exported = JSON.parse(
    await readFile(
      new URL('../src/app/api/scenario/scenario.schema.json', import.meta.url),
      'utf8',
    ),
  );
  assert.deepEqual(
    exported,
    z.toJSONSchema(ScenarioSchema, { target: 'draft-2020-12', io: 'input' }),
  );
  assert.equal(exported.$schema, schema.$schema);
  assert.doesNotMatch(JSON.stringify(exported), /timestampMs/);
});
