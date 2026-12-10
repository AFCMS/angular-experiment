import * as z from 'zod';
import { MyTestTopicDefinition } from './MyTestTopic.ts';
import { MyTestTopic2Definition } from './MyTestTopic2.ts';

export const registry = {
  ['MyTestTopic']: MyTestTopicDefinition,
  ['MyTestTopic2']: MyTestTopic2Definition,
} as const;

export const kafkaStepDataSchemas = [
  z.strictObject({
    topic: z.literal('MyTestTopic'),
    payload: registry['MyTestTopic'].inputValidator,
  }),
  z.strictObject({
    topic: z.literal('MyTestTopic2'),
    payload: registry['MyTestTopic2'].inputValidator,
  }),
] as const;
