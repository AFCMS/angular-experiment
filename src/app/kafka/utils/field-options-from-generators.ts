type GeneratorOptions<Generators> = {
  readonly [Field in keyof Generators]: { readonly generate: Generators[Field] };
};

/** Adapt the factory map exported by older generated topic modules. */
export function fieldOptionsFromGenerators<
  Generators extends Readonly<Record<string, () => unknown>>,
>(generators: Generators): GeneratorOptions<Generators> {
  const entries = Object.entries(generators).map(([field, generate]) => [field, { generate }]);
  return Object.fromEntries(entries) as GeneratorOptions<Generators>;
}
