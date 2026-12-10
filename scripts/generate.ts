import { generateKafka } from './generate_kafka.ts';

const { total, updated } = await generateKafka();
// Import the scenario validator after writing the topic modules it depends on.
const { generateScenarioSchema } = await import('./generate_schema.ts');
const scenarioUpdated = await generateScenarioSchema();
console.log(
  `Generated ${total} Kafka topics and the scenario schema; ${updated + Number(scenarioUpdated)} file(s) updated.`,
);
