import * as z from 'zod';
import { defineTopic, type TopicInput } from './define-topic.ts';

export const MyTestTopic2Definition = defineTopic(
  z
    .strictObject({
      key: z.string().describe('Product SKU'),
      value: z.strictObject({
        availability: z.enum(['IN_STOCK', 'BACKORDER', 'OUT_OF_STOCK']),
        sellable: z.boolean(),
        quantity: z.int().optional(),
        warehouse: z.string().optional(),
      }),
    })
    .meta({ title: 'Inventory availability update' })
    .describe('Reports the availability of a product.'),
  {
    factory: {},
  },
);

export type MyTestTopic2Record = z.output<typeof MyTestTopic2Definition.validator>;
export type MyTestTopic2Input = TopicInput<typeof MyTestTopic2Definition>;
