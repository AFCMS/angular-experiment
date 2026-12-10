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

function compileObject(schema: Record<string, unknown>, path: string): string {
  if (schema['additionalProperties'] !== false) {
    throw new Error(`${path}: objects must declare "additionalProperties": false.`);
  }
  const properties = object(schema['properties'], `${path}.properties`);
  const required = new Set(
    Object.hasOwn(schema, 'required') ? uniqueStrings(schema['required'], `${path}.required`) : [],
  );
  for (const name of required) {
    if (!Object.hasOwn(properties, name)) {
      throw new Error(`${path}.required: ${JSON.stringify(name)} is not a declared property.`);
    }
  }
  const fields = Object.entries(properties).map(([name, property]) => {
    const key = JSON.stringify(name);
    if (name in Object.prototype) {
      throw new Error(`${path}.properties[${key}]: unsupported property name.`);
    }
    const validator = compileNode(property, `${path}.properties[${key}]`);
    return `${key}: ${validator}${required.has(name) ? '' : '.optional()'}`;
  });
  return `z.strictObject({ ${fields.join(', ')} })`;
}

function readBound(
  schema: Record<string, unknown>,
  path: string,
  keyword: 'minimum' | 'maximum',
): number | undefined {
  if (!Object.hasOwn(schema, keyword)) return undefined;
  const limit = schema[keyword];
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new Error(`${path}.${keyword}: expected a finite number.`);
  }
  return limit;
}

function compileNumber(schema: Record<string, unknown>, path: string): string {
  const minimum = readBound(schema, path, 'minimum');
  const maximum = readBound(schema, path, 'maximum');
  let validator = schema['type'] === 'integer' ? 'z.int()' : 'z.number()';
  if (minimum !== undefined) validator += `.min(${minimum})`;
  if (maximum !== undefined) validator += `.max(${maximum})`;
  return validator;
}

function compileNode(value: unknown, path: string, root = false): string {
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

  let validator: string;
  switch (type) {
    case 'object':
      validator = compileObject(schema, path);
      break;
    case 'array':
      validator = `z.array(${compileNode(schema['items'], `${path}.items`)})`;
      break;
    case 'number':
    case 'integer':
      validator = compileNumber(schema, path);
      break;
    case 'string':
      if (Object.hasOwn(schema, 'enum')) {
        const values = uniqueStrings(schema['enum'], `${path}.enum`);
        if (values.length === 0) throw new Error(`${path}.enum: expected at least one value.`);
        validator =
          values.length === 1
            ? `z.literal(${JSON.stringify(values[0])})`
            : `z.enum(${JSON.stringify(values)})`;
        break;
      }
      validator = 'z.string()';
      break;
    default:
      validator = `z.${type}()`;
  }

  if (Object.hasOwn(schema, 'title')) {
    const title = schema['title'];
    if (typeof title !== 'string') throw new Error(`${path}.title: expected a string.`);
    validator += `.meta(${JSON.stringify({ title })})`;
  }
  if (Object.hasOwn(schema, 'description')) {
    const description = schema['description'];
    if (typeof description !== 'string') throw new Error(`${path}.description: expected a string.`);
    if (description) validator += `.describe(${JSON.stringify(description)})`;
  }
  return validator;
}

export function compileTopicSchema(value: unknown) {
  const schema = object(value, '#');
  if (schema['$schema'] !== draft || schema['type'] !== 'object') {
    throw new Error('Expected a draft 2020-12 object schema for a Kafka record.');
  }
  const validator = compileNode(schema, '#', true);
  const properties = object(schema['properties'], '#.properties');
  const timestamp = properties['timestampMs'];
  const timestampType =
    timestamp === undefined ? undefined : object(timestamp, 'timestampMs')['type'];
  return { validator, hasTimestamp: timestampType === 'integer' || timestampType === 'number' };
}
