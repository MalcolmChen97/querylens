import type { DatabaseAsset, RunConfig } from './types';
import { parameterValues, validateWorkload, validateParameters } from './engine/parameters';
import { validateRead, splitSql } from './engine/validation';
import { GENERATOR, SEED } from './engine/dataset';

export const MAX_SCENARIO_BYTES = 300000;
export interface Scenario {
  format: 'querylens/scenario-v1';
  source:
    | { kind: 'sample'; generator: string; seed: number; scale: number }
    | { kind: 'file'; sha256: string; name: string };
  settings: {
    title: string;
    sql: string;
    indexes: string;
    scale: RunConfig['scale'];
    repetitions: RunConfig['repetitions'];
    parameters: RunConfig['parameters'];
    workload?: RunConfig['workload'];
  };
}
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new Error('Unknown scenario field. Database bytes and report results are not accepted.');
}
export function createScenario(config: RunConfig, asset: DatabaseAsset | null): Scenario {
  if (config.sourceId && config.sourceId !== asset?.info.id)
    throw new Error('Load the original source before exporting this scenario.');
  const result: Scenario = {
    format: 'querylens/scenario-v1',
    source: asset
      ? { kind: 'file', sha256: asset.info.id, name: asset.info.name.slice(0, 500) }
      : { kind: 'sample', generator: GENERATOR, seed: SEED, scale: config.scale },
    settings: {
      title: config.title.slice(0, 200),
      sql: config.sql,
      indexes: config.indexes,
      scale: config.scale,
      repetitions: config.repetitions,
      parameters: config.parameters ?? {},
      ...(config.workload ? { workload: config.workload } : {}),
    },
  };
  return parseScenario(JSON.stringify(result, null, 2));
}
export function parseScenario(text: string): Scenario {
  if (
    text.length > MAX_SCENARIO_BYTES ||
    new TextEncoder().encode(text).length > MAX_SCENARIO_BYTES
  )
    throw new Error('Scenario file limit: 300 KB of UTF-8 text.');
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('The scenario is not valid JSON.');
  }
  if (
    !plain(value) ||
    value.format !== 'querylens/scenario-v1' ||
    !plain(value.source) ||
    !plain(value.settings)
  )
    throw new Error('Unsupported scenario format or version.');
  keys(value, ['format', 'source', 'settings']);
  const source = value.source,
    settings = value.settings;
  keys(settings, ['title', 'sql', 'indexes', 'scale', 'repetitions', 'parameters', 'workload']);
  if (
    typeof settings.title !== 'string' ||
    !settings.title.trim() ||
    settings.title.length > 200 ||
    typeof settings.sql !== 'string' ||
    typeof settings.indexes !== 'string' ||
    settings.indexes.length > 4000 ||
    ![10000, 50000, 100000].includes(settings.scale as number) ||
    ![7, 15, 25].includes(settings.repetitions as number)
  )
    throw new Error('Invalid scenario settings.');
  if (source.kind === 'sample') {
    keys(source, ['kind', 'generator', 'seed', 'scale']);
    if (source.generator !== GENERATOR || source.seed !== SEED || source.scale !== settings.scale)
      throw new Error('Sample generator, seed or scale does not match this version.');
  } else if (source.kind === 'file') {
    keys(source, ['kind', 'sha256', 'name']);
    if (
      typeof source.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(source.sha256) ||
      typeof source.name !== 'string' ||
      !source.name ||
      source.name.length > 500
    )
      throw new Error('Invalid source fingerprint.');
  } else throw new Error('Unsupported scenario source.');
  if (
    splitSql(settings.indexes).length > 4 ||
    splitSql(settings.indexes).some((statement) => !/^CREATE\s+INDEX\b/i.test(statement))
  )
    throw new Error('Scenarios may contain CREATE INDEX definitions only.');
  if (settings.workload !== undefined) {
    validateWorkload(settings.workload);
    for (const query of settings.workload) {
      keys(query as unknown as Record<string, unknown>, ['id', 'name', 'sql', 'cases']);
      for (const item of query.cases)
        keys(item as unknown as Record<string, unknown>, [
          'id',
          'label',
          'frequency',
          'parameters',
        ]);
    }
  }
  validateRead(settings.sql);
  if (settings.workload === undefined) validateParameters(settings.sql, settings.parameters);
  else parameterValues(settings.parameters);
  return value as unknown as Scenario;
}
export function applyScenario(scenario: Scenario, asset: DatabaseAsset | null): RunConfig {
  // Revalidate callers as well as file input; no uploaded configuration ever auto-runs.
  const checked = parseScenario(JSON.stringify(scenario));
  if (checked.source.kind === 'file' && checked.source.sha256 !== asset?.info.id)
    throw new Error(
      'Source mismatch. Import the exact database snapshot identified by this scenario’s SHA-256.',
    );
  return {
    ...checked.settings,
    experiment: 'scenario',
    sourceId: checked.source.kind === 'file' ? checked.source.sha256 : undefined,
    sessionOnly: true,
  };
}
export function saveScenario(scenario: Scenario): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'querylens.qlens.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
