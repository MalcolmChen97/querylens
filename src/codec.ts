// Versioned result formats use tagged JSON so integers and non-finite REALs never round or become null.
export const jsonReplacer = (_key: string, value: unknown): unknown => {
  if (typeof value === 'bigint') return { $integer: value.toString() };
  if (value instanceof Uint8Array) return { $blob: Array.from(value) };
  if (typeof value === 'number' && !Number.isFinite(value)) return { $real: String(value) };
  return value;
};
export const encodeJson = (value: unknown, pretty = false): string =>
  JSON.stringify(value, jsonReplacer, pretty ? 2 : undefined);
export function decodeJson(value: string): unknown {
  return JSON.parse(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 1) return item;
    if (typeof item.$integer === 'string' && /^-?\d{1,20}$/.test(item.$integer))
      return BigInt(item.$integer);
    if (
      Array.isArray(item.$blob) &&
      item.$blob.every(
        (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255,
      )
    )
      return new Uint8Array(item.$blob);
    if (['Infinity', '-Infinity', 'NaN'].includes(item.$real)) return Number(item.$real);
    return item;
  });
}
