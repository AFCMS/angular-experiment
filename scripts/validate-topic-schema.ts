import type { TopicSchema } from '../src/app/api/kafka/define-topic.ts';

const draft = 'https://json-schema.org/draft/2020-12/schema';

const keywordsByType: ReadonlyMap<string, readonly string[]> = new Map([
  ['object', ['properties', 'required', 'additionalProperties']],
  ['array', ['items']],
  ['string', ['enum']],
  ['boolean', []],
  ['null', []],
  ['number', ['minimum', 'maximum']],
  ['integer', ['minimum', 'maximum']],
]);

function object(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path}: expected an object.`);
  }
  return value as Record<string, unknown>;
}

function uniqueStrings(value: unknown, path: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((entry): entry is string => typeof entry === 'string') ||
    new Set(value).size !== value.length
  ) {
    throw new Error(`${path}: expected an array of unique strings.`);
  }
  return value;
}

function validateObject(schema: Record<string, unknown>, path: string) {
  if (schema['additionalProperties'] !== false) {
    throw new Error(`${path}: objects must declare "additionalProperties": false.`);
  }
  const properties = object(schema['properties'], `${path}.properties`);
  const required = Object.hasOwn(schema, 'required')
    ? uniqueStrings(schema['required'], `${path}.required`)
    : [];
  for (const name of required) {
    if (!Object.hasOwn(properties, name)) {
      throw new Error(`${path}.required: ${JSON.stringify(name)} is not a declared property.`);
    }
  }
  for (const [name, property] of Object.entries(properties)) {
    const key = JSON.stringify(name);
    if (name in Object.prototype) {
      throw new Error(`${path}.properties[${key}]: unsupported property name.`);
    }
    validateNode(property, `${path}.properties[${key}]`);
  }
}

function validateNode(value: unknown, path: string, root = false) {
  const schema = object(value, path);
  const type = schema['type'];
  const typeKeywords = typeof type === 'string' ? keywordsByType.get(type) : undefined;
  if (!typeKeywords) throw new Error(`${path}.type: unsupported or missing schema type.`);

  const allowed = new Set(['type', 'title', 'description', ...typeKeywords]);
  if (root) allowed.add('$schema');
  for (const keyword of Object.keys(schema)) {
    if (!allowed.has(keyword)) {
      throw new Error(`${path}: unsupported JSON Schema keyword ${JSON.stringify(keyword)}.`);
    }
  }

  switch (type) {
    case 'object':
      validateObject(schema, path);
      break;
    case 'array':
      validateNode(schema['items'], `${path}.items`);
      break;
    case 'number':
    case 'integer':
      for (const key of typeKeywords) {
        if (Object.hasOwn(schema, key) && !Number.isFinite(schema[key])) {
          throw new Error(`${path}.${key}: expected a finite number.`);
        }
      }
      break;
    case 'string':
      if (Object.hasOwn(schema, 'enum')) {
        const values = uniqueStrings(schema['enum'], `${path}.enum`);
        if (values.length === 0) throw new Error(`${path}.enum: expected at least one value.`);
      }
  }

  for (const key of ['title', 'description']) {
    if (Object.hasOwn(schema, key) && typeof schema[key] !== 'string') {
      throw new Error(`${path}.${key}: expected a string.`);
    }
  }
}

export function validateTopicSchema(value: unknown): asserts value is TopicSchema {
  const schema = object(value, '#');
  if (schema['$schema'] !== draft || schema['type'] !== 'object') {
    throw new Error('Expected a draft 2020-12 object schema for a Kafka record.');
  }
  validateNode(schema, '#', true);
}
