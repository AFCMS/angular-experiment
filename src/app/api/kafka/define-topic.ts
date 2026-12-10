import { fromJSONSchema, type InferJSONSchema, type JSONSchema } from '@afcms/schema-to-zod';
import * as z from 'zod';

export type TopicSchema = Extract<JSONSchema, object> & {
  readonly $schema: 'https://json-schema.org/draft/2020-12/schema';
  readonly type: 'object';
  readonly properties: Readonly<Record<string, JSONSchema>>;
  readonly additionalProperties: false;
};

type Factories<Payload> = {
  [Field in keyof Payload]?: () => Exclude<Payload[Field], undefined>;
};

type KeysOfUnion<Value> = Value extends unknown ? keyof Value : never;

function getRecordShape(validator: z.ZodType): z.core.$ZodShape {
  if (!(validator instanceof z.ZodObject) || validator.def.catchall?._zod.def.type !== 'never') {
    throw new TypeError('Expected a closed object schema for a Kafka record.');
  }
  return validator.shape;
}

export type TopicInput<Topic extends { inputValidator: z.ZodType; factories: object }> = z.output<
  Topic['inputValidator']
> & {
  [Field in keyof Topic['factories']]?: never;
};

export function defineTopic<
  const Schema extends TopicSchema,
  const Generated extends Factories<NoInfer<InferJSONSchema<Schema>>>,
>(
  schema: Schema,
  {
    factory: factories,
  }: {
    factory: Generated &
      Record<keyof Generated, () => unknown> &
      Record<
        Exclude<KeysOfUnion<Generated>, keyof Generated & keyof InferJSONSchema<Schema>>,
        never
      >;
  },
) {
  const validator = fromJSONSchema(schema);
  const entries = Object.entries(factories) as [string, () => unknown][];
  const callerFields = Object.entries(getRecordShape(validator)).filter(
    ([field]) => !Object.hasOwn(factories, field),
  );
  // The converter exposes the output type, but not the individual Zod field types.
  const callerValidator: z.ZodType = z.strictObject(Object.fromEntries(callerFields));
  const inputValidator = callerValidator as z.ZodType<
    Omit<InferJSONSchema<Schema>, keyof Generated>
  >;

  function createRecord(input: unknown) {
    const fields = inputValidator.parse(input);
    const generated = Object.fromEntries(entries.map(([field, factory]) => [field, factory()]));
    return validator.parse(Object.assign(fields, generated));
  }

  return { validator, inputValidator, factories, createRecord };
}
