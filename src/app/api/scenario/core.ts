import * as z from 'zod';
import { kafkaStepDataSchemas } from '../kafka/registry.ts';

export const ScenarioStepDelay = z.strictObject({
  type: z.literal('delay'),
  duration: z.number().int().min(0).max(60000),
});

export const ScenarioStepKafkaTopics = z.discriminatedUnion('topic', kafkaStepDataSchemas);

export const ScenarioStepKafka = z.strictObject({
  type: z.literal('kafka'),
  data: ScenarioStepKafkaTopics,
});

export const ScenarioStepSchema = z.discriminatedUnion('type', [
  ScenarioStepDelay,
  ScenarioStepKafka,
]);

export const ScenarioSchema = z
  .strictObject({
    $schema: z.string().optional(),
    name: z.string(),
    description: z.string().optional(),
    steps: z.array(ScenarioStepSchema),
  })
  .meta({
    title: 'Scenario',
    description: 'A scenario is a collection of steps that define a specific workflow or process.',
  });

export type ScenarioStep = z.output<typeof ScenarioStepSchema>;
export type Scenario = z.output<typeof ScenarioSchema>;
