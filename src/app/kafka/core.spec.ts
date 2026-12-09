import { expect, expectTypeOf, test, vi } from 'vitest';
import * as z from 'zod';
import { completeKafkaPayload, kafkaFromAvro } from './core';
import { keysWithChildProperty } from './utils/keys-with-child-property';

const schema = {
  type: 'record',
  name: 'Notification',
  fields: [
    { name: 'message', type: 'string' },
    { name: 'timestamp', type: 'long' },
  ],
} as const;

test('omits only generated fields, without calling the generator', () => {
  const generate = vi.fn(() => 123n);
  const { avro, options, validator, userValidator } = kafkaFromAvro(schema, {
    message: {},
    timestamp: { generate },
  });

  expectTypeOf(avro).toEqualTypeOf<typeof schema>();
  expectTypeOf(options.timestamp.generate).toEqualTypeOf<typeof generate>();
  expectTypeOf<z.output<typeof validator>>().toEqualTypeOf<{ message: string; timestamp: bigint }>();
  expectTypeOf<z.input<typeof userValidator>>().toEqualTypeOf<{ message: string }>();
  expectTypeOf<z.output<typeof userValidator>>().toEqualTypeOf<{ message: string }>();

  expect(z.parse(userValidator, { message: 'Hello' })).toEqual({ message: 'Hello' });
  expect(z.safeParse(userValidator, { message: 1 }).success).toBe(false);
  expect(z.safeParse(userValidator, { message: 'Hello', extra: true }).success).toBe(false);
  expect(z.safeParse(userValidator, { message: 'Hello', timestamp: 123n }).success).toBe(false);
  expect(z.safeParse(validator, { message: 'Hello' }).success).toBe(false);
  expect(z.parse(validator, { message: 'Hello', timestamp: 123n })).toEqual({
    message: 'Hello',
    timestamp: 123n,
  });
  expect(generate).not.toHaveBeenCalled();
});

test('completes validated user data with a fresh generator value on each call', () => {
  const generate = vi.fn(() => 200n).mockReturnValueOnce(100n);
  const definition = kafkaFromAvro(schema, { timestamp: { generate } });
  const input = z.parse(definition.userValidator, { message: 'Hello' });

  const payload = completeKafkaPayload(definition, input);
  expectTypeOf(payload).toEqualTypeOf<z.output<typeof definition.validator>>();
  expect(payload).toEqual({ message: 'Hello', timestamp: 100n });
  expect(completeKafkaPayload(definition, input)).toEqual({ message: 'Hello', timestamp: 200n });
  expect(input).toEqual({ message: 'Hello' });
  expect(generate).toHaveBeenCalledTimes(2);
});

test('keeps the full validator when no generators are supplied', () => {
  const defaultNotif = kafkaFromAvro(schema);
  const emptyNotif = kafkaFromAvro(schema, {});
  const noOpNotif = kafkaFromAvro(schema, { timestamp: {} });

  expect(defaultNotif.options).toEqual({});
  expectTypeOf(defaultNotif.userValidator).toEqualTypeOf(defaultNotif.validator);
  expectTypeOf(emptyNotif.userValidator).toEqualTypeOf(emptyNotif.validator);
  expectTypeOf(noOpNotif.userValidator).toEqualTypeOf(noOpNotif.validator);
  expect(z.parse(noOpNotif.userValidator, { message: 'Hello', timestamp: 123n })).toEqual({
    message: 'Hello',
    timestamp: 123n,
  });
  const input = { message: 'Hello', timestamp: 123n };
  expect(completeKafkaPayload(emptyNotif, input)).toEqual(input);
  expect(completeKafkaPayload(noOpNotif, input)).toEqual(input);
  expect(z.safeParse(noOpNotif.userValidator, { message: 'Hello' }).success).toBe(false);
});

test('accepts only an empty object when all fields are generated', () => {
  const definition = kafkaFromAvro(schema, {
    message: { generate: () => 'Hello' },
    timestamp: { generate: () => 123n },
  });
  const { userValidator } = definition;

  expectTypeOf<z.output<typeof userValidator>>().toEqualTypeOf<Record<string, never>>();
  expect(z.parse(userValidator, {})).toEqual({});
  expect(completeKafkaPayload(definition, {})).toEqual({ message: 'Hello', timestamp: 123n });
  expect(z.safeParse(userValidator, { message: 'Hello' }).success).toBe(false);
  expect(z.safeParse(userValidator, null).success).toBe(false);
});

test('keeps named references to types declared in generated fields working', () => {
  const { userValidator } = kafkaFromAvro(
    {
      type: 'record',
      name: 'NotificationWithReferences',
      fields: [
        {
          name: 'generated',
          type: {
            type: 'record',
            name: 'Details',
            fields: [{ name: 'message', type: 'string' }],
          },
        },
        { name: 'input', type: 'Details' },
      ],
    },
    { generated: { generate: () => ({ message: 'Hello' }) } },
  );

  expect(z.parse(userValidator, { input: { message: 'Hello' } })).toEqual({
    input: { message: 'Hello' },
  });
  expect(z.safeParse(userValidator, { input: { message: 'Hello', extra: true } }).success).toBe(false);
});

test('rejects invalid option types at compile time', () => {
  expectTypeOf((generate: (() => bigint) | undefined, enabled: boolean) => {
    // @ts-expect-error Only record schemas are accepted.
    kafkaFromAvro('long');
    // @ts-expect-error The timestamp generator must return bigint.
    kafkaFromAvro(schema, { timestamp: { generate: () => 123 } });
    // @ts-expect-error A supplied generator cannot need arguments.
    kafkaFromAvro(schema, { timestamp: { generate: (value: bigint) => value } });

    const unknownField = { timestamp: {}, typo: {} };
    // @ts-expect-error Only Avro field names are accepted, including when passed in a variable.
    kafkaFromAvro(schema, unknownField);

    const unknownOption = { timestamp: { generate: () => 123n, typo: true } };
    // @ts-expect-error generate is the only supported field option.
    kafkaFromAvro(schema, unknownOption);
    // @ts-expect-error A generator must be known to be present or left out entirely.
    kafkaFromAvro(schema, { timestamp: { generate } });

    const conditionalOptions = enabled ? { timestamp: { generate: () => 123n } } : {};
    // @ts-expect-error Which fields are generated cannot depend on the branch taken.
    kafkaFromAvro(schema, conditionalOptions);

    const conditionalGenerator = enabled ? { generate: () => 123n } : {};
    // @ts-expect-error The same requirement applies to a conditional field entry.
    kafkaFromAvro(schema, { timestamp: conditionalGenerator });

    const emptyRecord = { type: 'record', name: 'Empty', fields: [] } as const;
    // @ts-expect-error A record with no fields accepts no field options.
    kafkaFromAvro(emptyRecord, { timestamp: {} });
  }).toBeFunction();
});

test('finds keys by own child property, not by truthiness or inheritance', () => {
  const token = Symbol('token');
  const parent = {
    timestamp: { generate: undefined },
    message: {},
    inherited: Object.create({ generate: true }) as { generate: boolean },
    nested: { child: { generate: true } },
    absent: null,
    1: { [token]: true },
  };
  const matches = keysWithChildProperty(parent, 'generate');
  const symbolMatches = keysWithChildProperty(parent, token);

  expectTypeOf(matches).toEqualTypeOf<('timestamp' | 'inherited')[]>();
  expectTypeOf(symbolMatches).toEqualTypeOf<'1'[]>();
  expect(matches).toEqual(['timestamp']);
  expect(symbolMatches).toEqual(['1']);
});
