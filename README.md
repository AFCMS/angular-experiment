# Kafka relay playground

An Angular Kafka relay client with draft 2020-12 JSON Schemas, generated Zod validators, and typed scenario files. No relay server or scenario runner is included.

## Generate topic and scenario schemas

Edit or add a `.schema.json` file in [the Kafka topic directory](src/app/api/kafka), then run:

```sh
pnpm generate
pnpm typecheck
```

The filename (without `.schema.json`) is the topic name. Names must be unique TypeScript identifiers. Each source schema describes one complete Kafka record, including fields filled by factories. The generator writes the schema as an object literal in `defineTopic`; `@afcms/schema-to-zod` converts that literal to a Zod validator at runtime and infers the record type. The topic module also exports the caller input type, which excludes fields supplied by factories. [The registry](src/app/api/kafka/registry.ts) is generated from those modules. Commit the sources and generated files together.

The supported draft 2020-12 subset is closed objects (`properties`, `required`, and `additionalProperties: false`), arrays with `items`, strings and string enums, booleans, nulls, numbers, and integers with optional inclusive bounds. As in Zod's `fromJSONSchema`, integers are limited to JavaScript's safe-integer range even without explicit bounds. `title` and non-empty `description` are carried through. Unsupported keywords fail generation instead of being ignored.

## Generate fields at send time

A declared top-level numeric `timestampMs` field gets a `() => Date.now()` factory when the factory map is empty. Edit the `factory` object in the second argument to `defineTopic` to configure generated fields. For example, replace the `timestampMs` entry in [MyTestTopic.ts](src/app/api/kafka/MyTestTopic.ts) with `timestampMs: () => 1_700_000_000_000`.

Regeneration updates the inline schema and leaves non-empty factory maps untouched. Factories are synchronous, take no arguments, and must return the type of the corresponding top-level field. A field with a factory must not be supplied by callers.

## Send a record

Inject `KafkaService`, then subscribe to the request:

```ts
kafka
  .send('MyTestTopic', {
    key: 'order-42',
    value: { status: 'PAID', expedited: true },
  })
  .subscribe();
```

Each subscription validates the input, runs the topic factories, validates the completed record, and posts `{ records: [record] }` to `/api/kafka/MyTestTopic`. The response is text. Configure your relay or development proxy to serve those endpoints.

[MyTestTopic](src/app/api/kafka/MyTestTopic.schema.json) models order status updates. [MyTestTopic2](src/app/api/kafka/MyTestTopic2.schema.json) models product availability.

## Define a REST GET request

Add a `get` entry for the URL in [the REST registry](src/app/api/rest/core.ts). Omit the
`body` schema. The `path` schema must declare exactly the parameters in the URL, and
`response` describes the expected JSON.

```ts
export const Registry = defineRegistry({
  '/ma/route/{routeId}/stop': {
    get: {
      path: z.strictObject({ routeId: z.string().min(1) }),
      query: z.strictObject({ count: z.int().optional() }),
      response: z.array(z.strictObject({ stopId: z.string(), timestamp: z.number() })),
    },
  },
});
```

Call it with `fetchRest`. The return type is inferred from the response schema.

```ts
const stops = await fetchRest('get', '/ma/route/{routeId}/stop', {
  path: { routeId: 'route-42' },
  query: { count: 10 },
});
```

Omit `path` for a URL without placeholders and omit `query` for an operation that
takes no query parameters. For example, `'/ma/route': { get: { response: routesSchema } }`
can be called as `fetchRest('get', '/ma/route')` or `rest.request('get', '/ma/route')`.

## Validate a scenario

[ScenarioSchema](src/app/api/scenario/core.ts) validates delay and Kafka steps. Kafka steps use the same per-topic input validators as the service. They do not include generated fields.

```json
{
  "name": "Order update",
  "steps": [
    { "type": "delay", "duration": 250 },
    {
      "type": "kafka",
      "data": {
        "topic": "MyTestTopic",
        "payload": {
          "key": "order-42",
          "value": { "status": "PAID", "expedited": true }
        }
      }
    }
  ]
}
```

Use [scenario.schema.json](src/app/api/scenario/scenario.schema.json) for editor validation. `pnpm generate` refreshes it after regenerating the Kafka topic modules.

```sh
pnpm test --watch=false
pnpm build
```
