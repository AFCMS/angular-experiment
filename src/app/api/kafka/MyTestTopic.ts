import * as z from 'zod';
import { defineTopic, type TopicInput } from './define-topic.ts';

export const MyTestTopicDefinition = defineTopic(
  z
    .strictObject({
      key: z.string().describe('Order ID'),
      value: z.strictObject({
        status: z.enum(['CREATED', 'PAID', 'CANCELLED']),
        expedited: z.boolean(),
        note: z.string().optional(),
      }),
      timestampMs: z.int().describe('Unix time in milliseconds'),
    })
    .meta({ title: 'Order status update' })
    .describe("Reports a change in an order's lifecycle."),
  {
    factory: {
      timestampMs: () => Date.now(),
    },
  },
);

export type MyTestTopicRecord = z.output<typeof MyTestTopicDefinition.validator>;
export type MyTestTopicInput = TopicInput<typeof MyTestTopicDefinition>;
