import type * as z from 'zod';
import { defineTopic, type TopicInput } from './define-topic.ts';

export const MyTestTopicDefinition = defineTopic(
  {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Order status update',
    description: "Reports a change in an order's lifecycle.",
    type: 'object',
    additionalProperties: false,
    properties: {
      key: {
        type: 'string',
        description: 'Order ID',
      },
      value: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: {
            type: 'string',
            enum: ['CREATED', 'PAID', 'CANCELLED'],
          },
          expedited: {
            type: 'boolean',
          },
          note: {
            type: 'string',
          },
        },
        required: ['status', 'expedited'],
      },
      timestampMs: {
        type: 'integer',
        description: 'Unix time in milliseconds',
      },
    },
    required: ['key', 'value', 'timestampMs'],
  },
  {
    factory: {
      timestampMs: () => Date.now(),
    },
  },
);

export type MyTestTopicRecord = z.output<typeof MyTestTopicDefinition.validator>;
export type MyTestTopicInput = TopicInput<typeof MyTestTopicDefinition>;
