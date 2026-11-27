import type { Parameters, WorkloadQuery } from '../types';
import { validateRead } from './validation';

export function parameterNames(sql: string): string[] {
  const names = new Set<string>();
  let quote = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      if (c === quote) {
        if (sql[i + 1] === quote && quote !== ']') i++;
        else quote = '';
      }
      continue;
    }
    if (["'", '"', '`', '['].includes(c)) {
      quote = c === '[' ? ']' : c;
      continue;
    }
    if (['?', '@', '$'].includes(c))
      throw new Error('Use named :parameters; positional, @ and $ parameters are not supported.');
    if (c === ':') {
      const match = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(sql.slice(i + 1));
      if (!match) throw new Error('Parameter names must use :name syntax.');
      names.add(match[0]);
      i += match[0].length;
    }
  }
  return [...names];
}
export function parameterValues(input: unknown): Parameters {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Parameters must be a JSON object.');
  const params = input as Parameters;
  for (const [name, value] of Object.entries(params)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name))
      throw new Error('Parameter names must use :name syntax.');
    if (value !== null && typeof value !== 'string' && typeof value !== 'number')
      throw new Error(`Parameter ${name} must be text, a safe number or null.`);
    if (typeof value === 'string' && value.length > 4000)
      throw new Error(`Parameter ${name} exceeds 4,000 characters.`);
    if (
      typeof value === 'number' &&
      (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    )
      throw new Error(
        `Parameter ${name} is not a safe number. Pass 64-bit integers as text and use CAST(:${name} AS INTEGER).`,
      );
  }
  return { ...params };
}
export function validateParameters(sql: string, input: unknown = {}): Parameters {
  const params = parameterValues(input);
  const names = new Set(parameterNames(validateRead(sql)));
  for (const name of names) {
    if (!Object.hasOwn(params, name)) throw new Error(`Missing parameter: ${name}.`);
  }
  for (const name of Object.keys(params)) {
    if (!names.has(name)) throw new Error(`Unused parameter: ${name}.`);
  }
  return params;
}
export function sqlBindings(params: Parameters): Record<string, string | number | null> {
  return Object.fromEntries(Object.entries(params).map(([name, value]) => [':' + name, value]));
}
export function validateWorkload(value: unknown): asserts value is WorkloadQuery[] {
  const validId = (id: unknown) =>
    typeof id === 'string' &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(id) &&
    !['__proto__', 'constructor', 'prototype'].includes(id);
  if (!Array.isArray(value) || !value.length || value.length > 8)
    throw new Error('Use between one and eight workload queries.');
  const ids = new Set<string>();
  let total = 0;
  for (const query of value as WorkloadQuery[]) {
    if (
      !query ||
      !validId(query.id) ||
      !query.id ||
      ids.has(query.id) ||
      query.id.length > 100 ||
      typeof query.name !== 'string' ||
      !query.name.trim() ||
      query.name.length > 100 ||
      typeof query.sql !== 'string'
    )
      throw new Error('Each query needs a unique ID, a name (1–100 characters) and SQL.');
    ids.add(query.id);
    validateRead(query.sql);
    if (!Array.isArray(query.cases) || !query.cases.length || query.cases.length > 8)
      throw new Error('Each query needs one to eight parameter cases.');
    const cases = new Set<string>();
    for (const item of query.cases) {
      if (
        !item ||
        !validId(item.id) ||
        !item.id ||
        cases.has(item.id) ||
        item.id.length > 100 ||
        typeof item.label !== 'string' ||
        !item.label.trim() ||
        item.label.length > 100 ||
        !Number.isInteger(item.frequency) ||
        item.frequency < 1 ||
        item.frequency > 1000000
      )
        throw new Error(
          'Each case needs a unique ID, a label and an integer frequency from 1 to 1,000,000.',
        );
      cases.add(item.id);
      validateParameters(query.sql, item.parameters);
      total++;
    }
  }
  if (total > 24) throw new Error('A workload may contain at most 24 parameter cases.');
}
