# Kafka relay playground

Small Angular Material cells backed by Avro-derived Zod schemas.

```sh
pnpm start
pnpm build
pnpm test --watch=false
pnpm typecheck
```

## Generate topic modules

After adding or editing an Avro schema in [src/app/kafka/defs](src/app/kafka/defs), run generation manually:

```sh
pnpm generate:kafka
```

Start, build, watch, type checks, and tests do not regenerate application files. The generator takes no arguments and reads only `.json` files under the definitions directory, including nested folders. Each schema must declare an Avro record. For example, [MyTopic.json](src/app/kafka/defs/MyTopic.json) produces [MyTopic.ts](src/app/kafka/defs/MyTopic.ts), which exports `MyTopicAvro`, `MyTopicDefinition`, and the inferred `MyTopic` payload type. Exports use the filename, not the Avro record name.

It also regenerates [registry.ts](src/app/kafka/defs/registry.ts), which maps topic names to their typed definitions. Each entry has the Avro declaration, field options, a full `validator`, and a `userValidator` that excludes generated fields. Topic filenames must be valid TypeScript identifiers and unique across folders; the root name `registry` is reserved. Removing a schema removes its registry entry without deleting its topic module.

New modules start with empty field options. Edit them by hand in the topic's TypeScript file to configure generators:

```ts
export const MyTopicDefinition = kafkaFromAvro(MyTopicAvro, {
  timestamp: { generate: () => BigInt(Date.now()) },
});
```

Field names and generator return types are checked against the inferred topic type. To use the generators in a cell, spread `getFieldGenerators(MyTopicDefinition.options)` into its defaults. The cell runs the generators on every send and excludes their fields from presets and editable fields.

On existing modules, regeneration replaces only the Avro declaration. Factories, imports, comments, and other handwritten code stay untouched. The generator validates all schemas before writing and only updates changed files. Commit both the `.json` sources and their generated TypeScript files.

Run generator tests independently with `pnpm test:scripts`. The full `pnpm test --watch=false` command runs them before the Angular tests. Scripts use Node's built-in TypeScript support and the project's Node 26 runtime.

## Export topic JSON Schemas

After generating the topic registry, export it to a JSON file outside the definitions directory:

```sh
node --run generate:kafka:json-schema > kafka-topics.schema.json
```

The output is an array with one `{ "topic": "...", "schema": { ... } }` entry per registered topic. Each `schema` describes the full payload, including generated fields. Avro longs are described as JSON integers, without their 64-bit bounds; types without a default relay encoding, such as `bytes` and `fixed`, are left unconstrained.

## Configure a cell

[MyTopicsConfig.ts](src/app/kafka/MyTopicsConfig.ts) is the working example:

```ts
import { getFieldGenerators } from './core';
import { MyTopicDefinition } from './defs/MyTopic';

export const eventCell = defineKafkaCell(MyTopicDefinition.validator, {
  title: 'Events',
  endpoint: '/api/kafka/events',
  defaults: {
    id: 1n,
    status: 'NEW',
    note: null,
    ...getFieldGenerators(MyTopicDefinition.options),
  },
  fields: {
    id: true,
    note: { complete: (query) => findNotes(query) },
  },
  presets: {
    'Send DONE': { id: 1n, status: 'DONE', note: 'Processed' },
  },
});
```

Avro v2 produces Zod Core schemas. The shared adapter uses Core parsing and introspection, while continuing to accept Classic Zod objects. For direct validation, use `parse(MyTopicDefinition.validator, value)` from `zod/v4/core`. Use `MyTopicDefinition.userValidator` for input that must not contain generated fields.

- Defaults are complete and typed from the schema. A function means a fresh value on every send.
- Presets are named complete payloads, excluding fields supplied by dynamic factories. Clicking a preset sends it immediately, independently of edits.
- Only keys in `fields` can be edited. Use `true` to infer the control and label from the schema. Omitted fields stay fixed.
- `fields` and `presets` are optional, so a cell can simply send its defaults.
- Enum fields automatically become selects. Optional `label` and `options` override their presentation.
- Text `complete(query)` handlers can return arrays, Promises, or RxJS Observables. Results retain the schema's string type. Lookups are debounced, stale results discarded, and lookup failures recover on the next query.
- The compact `null` toggle preserves the difference between null and an empty string.
- Nested or specialized values use `{ parse: (text) => value, format: (value) => text }`, with both directions typed against the field.

Import [KafkaCell](src/app/kafka/kafka-cell.ts) and bind the definition:

```html
<app-kafka-cell [definition]="eventCell" />
```

Add your cells to [KafkaWorkspace](src/app/kafka/kafka-workspace.ts) and its [template](src/app/kafka/kafka-workspace.html). Each instance has independent state and automatically generated input IDs.

## Connect the relay

Replace the example `/api/kafka/my-topic` route with your relay endpoint or configure a development proxy. No backend is included.

For programmatic sends, inject `KafkaService` and subscribe to the result of `kafka.send('MyTopic', { id: 1n, status: 'NEW', note: null })`. Each subscription calls `completeKafkaPayload` to validate the user fields, generate the missing fields, and validate the complete record before posting. The service uses the registry key as the URL segment under `/api/kafka/`, with `my-topic` as the route for `MyTopic`.

Requests use POST with JSON. The default serializer preserves `bigint` values as exact JSON integer tokens. Optional `headers` and a typed `serialize(payload)` callback support relay-specific envelopes, tagged unions, string longs, or byte encodings.

All outgoing payloads are validated before HTTP runs. Invalid submissions focus the first invalid field, duplicate sends are blocked while pending, and requests are canceled when their cell is destroyed.
