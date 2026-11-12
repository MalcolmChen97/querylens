import type { Stats } from '../types';
export function percentile(sorted: number[], p: number): number {
  const point = (sorted.length - 1) * p;
  const lower = Math.floor(point),
    upper = Math.ceil(point);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (point - lower);
}
export function summarize(samples: number[]): Stats {
  if (!samples.length || samples.some((n) => !Number.isFinite(n) || n < 0))
    throw new Error('Measurement samples must be non-negative finite numbers.');
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    q1: percentile(sorted, 0.25),
    q3: percentile(sorted, 0.75),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}
