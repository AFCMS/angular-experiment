import * as z from 'zod';

type Factories<Shape extends z.core.$ZodShape> = {
  [Field in keyof Shape]?: () => Exclude<z.output<Shape[Field]>, undefined>;
};

type KeysOfUnion<Value> = Value extends unknown ? keyof Value : never;

export type TopicInput<Topic extends { inputValidator: z.ZodType; factories: object }> = z.input<
  Topic['inputValidator']
> & {
  [Field in keyof Topic['factories']]?: never;
};

export function defineTopic<
  const Shape extends z.core.$ZodShape,
  const Generated extends Factories<NoInfer<Shape>>,
>(
  validator: z.ZodObject<Shape, z.core.$strict>,
  {
    factory: factories,
  }: {
    factory: Generated &
      Record<keyof Generated, () => unknown> &
      Record<Exclude<KeysOfUnion<Generated>, keyof Generated & keyof Shape>, never>;
  },
) {
  // The factory map has only known, required own keys. Remove exactly those keys from the shape.
  const entries = Object.entries(factories) as [string, () => unknown][];
  const callerFields = Object.entries(validator.shape).filter(
    ([field]) => !Object.hasOwn(factories, field),
  );
  const inputValidator = z.strictObject(
    Object.fromEntries(callerFields) as Omit<Shape, keyof Generated>,
  );

  function createRecord(input: unknown) {
    const fields = inputValidator.parse(input);
    const generated = Object.fromEntries(entries.map(([field, factory]) => [field, factory()]));
    return validator.parse(Object.assign(fields, generated));
  }

  return { validator, inputValidator, factories, createRecord };
}
