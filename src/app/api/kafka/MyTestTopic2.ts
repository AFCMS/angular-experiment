import type * as z from 'zod';
import { defineTopic, type TopicInput } from './define-topic.ts';

export const MyTestTopic2Definition = defineTopic(
  {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Inventory availability update',
    description: 'Reports the availability of a product.',
    type: 'object',
    additionalProperties: false,
    properties: {
      key: {
        type: 'string',
        description: 'Product SKU',
      },
      value: {
        type: 'object',
        additionalProperties: false,
        properties: {
          availability: {
            type: 'string',
            enum: ['IN_STOCK', 'BACKORDER', 'OUT_OF_STOCK'],
          },
          sellable: {
            type: 'boolean',
          },
          quantity: {
            type: 'integer',
          },
          warehouse: {
            type: 'string',
          },
        },
        required: ['availability', 'sellable'],
      },
    },
    required: ['key', 'value'],
  },
  {
    factory: {},
  },
);

export type MyTestTopic2Record = z.output<typeof MyTestTopic2Definition.validator>;
export type MyTestTopic2Input = TopicInput<typeof MyTestTopic2Definition>;
