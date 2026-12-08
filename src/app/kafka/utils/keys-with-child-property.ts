type RuntimeKey<Key> = Key extends number ? `${Key}` : Key;

type ChildKeys<Child> = Child extends object ? RuntimeKey<keyof Child> : never;

export type KeysWithChildProperty<Parent, Property extends PropertyKey> = Parent extends object
  ? {
      [Key in keyof Parent]-?: RuntimeKey<Property> & ChildKeys<Parent[Key]> extends never
        ? never
        : RuntimeKey<Key>;
    }[keyof Parent]
  : never;

/** Find own keys whose direct value owns the given property, even if its value is undefined. */
export function keysWithChildProperty<Parent extends object, const Property extends PropertyKey>(
  parent: Parent,
  property: Property,
): KeysWithChildProperty<Parent, Property>[] {
  const keys = Reflect.ownKeys(parent).filter((key) => {
    const child: unknown = Reflect.get(parent, key);
    return (
      child !== null &&
      (typeof child === 'object' || typeof child === 'function') &&
      Object.hasOwn(child, property)
    );
  });
  return keys as KeysWithChildProperty<Parent, Property>[];
}
