import { avroMetadata } from '@afcms/avro-zod';
import * as z from 'zod/v4/core';
import { registry } from '../src/app/kafka/defs/registry.ts';

export function generateKafkaJsonSchema(
  topics: Readonly<Record<string, { readonly validator: z.$ZodType }>>,
) {
  return Object.entries(topics).map(([topic, { validator }]) => ({
    topic,
    schema: z.toJSONSchema(validator, {
      unrepresentable: ({ zodSchema }) => {
        // The default relay serializer writes bigint values as JSON integer tokens.
        if (zodSchema._zod.def.type === 'bigint') return { type: 'integer' };

        if (zodSchema._zod.def.type === 'custom') {
          const source = avroMetadata.get(zodSchema)?.source;
          const type =
            source && typeof source === 'object' && 'type' in source ? source.type : source;
          if (type === 'float' || type === 'double') return { type: 'number' };
        }

        // Binary and other custom values have no default JSON encoding.
        return 'any';
      },
    }),
  }));
}

if (import.meta.main) {
  console.log(JSON.stringify(generateKafkaJsonSchema(registry), null, 2));
}
