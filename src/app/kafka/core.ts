import { fromAvro, type AvroSchema, type ToZod } from '@afcms/avro-zod';
import * as z from "zod/v4/core";
import {
  keysWithChildProperty,
  type KeysWithChildProperty,
} from './utils/keys-with-child-property.ts';

type AvroRecord = Extract<AvroSchema, { readonly type: 'record' }>;

type KafkaNotifOption<Value> = {
  readonly generate?: () => Value;
};

type RecordShape<Validator> = Validator extends z.$ZodObject<infer Shape, z.$strict> ? Shape : {};

type KafkaNotifOptions<Shape extends z.$ZodShape> = {
  readonly [Field in keyof Shape]?: KafkaNotifOption<z.output<Shape[Field]>>;
};

type KeysOfUnion<Value> = Value extends object ? keyof Value : never;

type GeneratedFields<Options> = {
  [Field in keyof Options & string]: Options[Field] extends Required<KafkaNotifOption<unknown>>
    ? Field
    : never;
}[keyof Options & string];

// Reject unknown fields and options whose generator presence is not known at compile time.
type CheckedOptions<Avro extends AvroRecord, Options> = Record<
  | Exclude<KeysOfUnion<Options>, keyof RecordShape<ToZod<Avro>>>
  | Exclude<KeysWithChildProperty<Options, 'generate'>, GeneratedFields<Options>>,
  never
> & {
  [Field in keyof Options]-?: Record<
    Exclude<KeysOfUnion<Options[Field]>, keyof KafkaNotifOption<unknown>>,
    never
  >;
};

type UserValidator<Validator, Options> = [GeneratedFields<Options>] extends [never]
  ? Validator
  : Validator extends z.$ZodObject<infer Shape, z.$strict>
    ? z.$ZodObject<Omit<Shape, GeneratedFields<Options>>, z.$strict>
    : Validator;

interface KafkaNotif<Avro extends AvroRecord, Options extends object> {
  readonly avro: Avro;
  readonly validator: ToZod<Avro>;
  readonly options: Options;
  readonly userValidator: UserValidator<ToZod<Avro>, Options>;
}

type RuntimeOptions = Readonly<Record<PropertyKey, KafkaNotifOption<unknown> | undefined>>;

function generatorFields(options: RuntimeOptions) {
  return keysWithChildProperty(options, 'generate').filter(
    (field) => typeof options[field]?.generate === 'function',
  );
}

type FieldGenerators<Options> = {
  readonly [Field in GeneratedFields<Options>]: Options[Field] extends {
    readonly generate: infer Generate;
  }
    ? Generate
    : never;
};

/** Return the configured factories without running them, for consumers that take a factory map. */
export function getFieldGenerators<const Options extends RuntimeOptions>(
  options: Options,
): FieldGenerators<Options> {
  const entries = generatorFields(options).map((field) => [field, options[field]?.generate]);
  return Object.fromEntries(entries) as FieldGenerators<Options>;
}

function omitGeneratedFields(validator: z.$ZodType, options: RuntimeOptions): z.$ZodType {
  const generatedFields = generatorFields(options);
  if (generatedFields.length === 0) return validator;

  const mask = Object.fromEntries(generatedFields.map((field) => [field, true]));
  // fromAvro compiles record declarations to strict Zod Core objects.
  return z.util.omit(validator as z.$ZodObject, mask) as z.$ZodObject;
}

/** Build the full-record validator and the validator for user-supplied fields. */
export function kafkaFromAvro<const Avro extends AvroRecord>(schema: Avro): KafkaNotif<Avro, {}>;
/** Omit the fields with generators from the user validator without running the generators. */
export function kafkaFromAvro<const Avro extends AvroRecord, const Options extends object>(
  schema: Avro,
  options: KafkaNotifOptions<RecordShape<ToZod<NoInfer<Avro>>>> &
    Options &
    NoInfer<CheckedOptions<Avro, Options>>,
): KafkaNotif<Avro, Options>;
export function kafkaFromAvro(schema: AvroRecord, options: RuntimeOptions = {}) {
  const validator = fromAvro(schema);
  return {
    avro: schema,
    validator,
    options,
    userValidator: omitGeneratedFields(validator, options),
  };
}
