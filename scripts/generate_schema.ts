import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as z from 'zod';
import { ScenarioSchema } from '../src/app/api/scenario/core.ts';
import { readTextIfExists } from './utils/files.ts';

const outputPath = join(import.meta.dirname, '../src/app/api/scenario/scenario.schema.json');

export async function generateScenarioSchema() {
  const schema = z.toJSONSchema(ScenarioSchema, { target: 'draft-2020-12', io: 'input' });
  const content = JSON.stringify(schema, null, 2) + '\n';
  if ((await readTextIfExists(outputPath)) === content) return false;
  await writeFile(outputPath, content, 'utf8');
  return true;
}

if (import.meta.main) {
  const updated = await generateScenarioSchema();
  console.log(updated ? 'Updated the scenario schema.' : 'The scenario schema is up to date.');
}
