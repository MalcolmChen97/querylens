import type { TableInfo } from '../types';
// Split only outside SQL strings, quoted identifiers and comments. SQLite parses the result.
export function splitSql(source: string): string[] {
  if (source.includes('\0')) throw new Error('SQL text cannot contain a NUL character.');
  const statements: string[] = [];
  let current = '';
  let quote = '';
  let line = false;
  let block = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i],
      next = source[i + 1];
    if (line) {
      if (c === '\n') {
        line = false;
        current += ' ';
      }
      continue;
    }
    if (block) {
      if (c === '*' && next === '/') {
        block = false;
        current += ' ';
        i++;
      }
      continue;
    }
    if (quote) {
      current += c;
      if (c === quote) {
        if (next === quote && quote !== ']') {
          current += next;
          i++;
        } else quote = '';
      }
      continue;
    }
    if (c === '-' && next === '-') {
      line = true;
      i++;
      continue;
    }
    if (c === '/' && next === '*') {
      block = true;
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '[') quote = ']';
    if (c === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else current += c;
  }
  if (quote || block) throw new Error('An SQL string, identifier or comment is not closed.');
  if (current.trim()) statements.push(current.trim());
  return statements;
}

export function validateRead(sql: string): string {
  if (sql.length > 20000) throw new Error('Keep the query under 20,000 characters.');
  const statements = splitSql(sql);
  if (statements.length !== 1) throw new Error('Enter exactly one SELECT or WITH query.');
  if (!/^(SELECT|WITH)\b/i.test(statements[0]))
    throw new Error('Only SELECT or WITH queries are allowed.');
  return statements[0];
}

const columns: Record<string, string[]> = {
  orders: ['id', 'customer_id', 'product_id', 'status', 'created_at', 'total_cents'],
  customers: ['id', 'name', 'country'],
  products: ['id', 'name', 'category'],
};

export function validateIndexes(sql: string, schema?: TableInfo[]): string[] {
  if (sql.length > 4000) throw new Error('Keep index definitions under 4,000 characters.');
  const statements = splitSql(sql);
  if (statements.length > 4) throw new Error('Compare at most four indexes in one experiment.');
  const names = new Set<string>();
  const available = schema
    ? Object.fromEntries(
        schema
          .filter((table) => table.kind === 'table')
          .map((table) => [
            table.name.toLowerCase(),
            table.columns.map((column) => column.name.toLowerCase()),
          ]),
      )
    : columns;
  for (const statement of statements) {
    const tokens = tokenize(statement);
    let position = 0;
    const take = (expected: string) => {
      if (tokens[position]?.raw.toUpperCase() !== expected)
        throw new Error(`Expected ${expected} in CREATE INDEX definition.`);
      position++;
    };
    const identifier = () => {
      const token = tokens[position++];
      if (!token || token.kind !== 'id')
        throw new Error(
          'Expected a table, column or index name. Quote names containing spaces with double quotes.',
        );
      return token.value;
    };
    take('CREATE');
    take('INDEX');
    const name = identifier();
    if (/^sqlite_/i.test(name) || names.has(name.toLowerCase()))
      throw new Error('Index names must be unique and must not start with sqlite_.');
    names.add(name.toLowerCase());
    take('ON');
    const table = identifier();
    const fields = Object.hasOwn(available, table.toLowerCase())
      ? available[table.toLowerCase()]
      : undefined;
    if (!fields)
      throw new Error(
        `Unknown index table: ${table}. Indexes can be created on ordinary tables only.`,
      );
    const column = () => {
      const value = identifier();
      if (!fields.includes(value.toLowerCase()))
        throw new Error(`Unknown index column in ${table}: ${value}.`);
    };
    take('(');
    let count = 0;
    do {
      if (++count > 6) throw new Error('An index may contain at most six columns.');
      column();
      if (['ASC', 'DESC'].includes(tokens[position]?.raw.toUpperCase())) position++;
      if (tokens[position]?.raw !== ',') break;
      position++;
    } while (true);
    take(')');
    if (tokens[position]?.raw.toUpperCase() === 'WHERE') {
      position++;
      column();
      if (tokens[position]?.raw.toUpperCase() === 'IS') {
        position++;
        take('NULL');
      } else {
        take('=');
        if (!tokens[position] || !['string', 'number'].includes(tokens[position].kind))
          throw new Error(
            'A partial index predicate must compare one column with a string or number, or use IS NULL.',
          );
        position++;
      }
    }
    if (position !== tokens.length)
      throw new Error(
        'Use simple column indexes with optional ASC/DESC and a single WHERE column = value predicate. Other DDL and index expressions are not supported.',
      );
  }
  return statements;
}

function tokenize(statement: string): { raw: string; value: string; kind: string }[] {
  const output: { raw: string; value: string; kind: string }[] = [];
  const pattern =
    /\s+|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|'(?:''|[^'])*'|[a-zA-Z_][a-zA-Z0-9_]*|-?\d+(?:\.\d+)?|[(),=]/gy;
  let position = 0;
  while (position < statement.length) {
    pattern.lastIndex = position;
    const match = pattern.exec(statement);
    if (!match)
      throw new Error(
        'Unsupported index syntax. Quote unusual identifiers and use plain column indexes.',
      );
    const raw = match[0];
    position = pattern.lastIndex;
    if (/^\s+$/.test(raw)) continue;
    const quoted = ['"', '`', '['].includes(raw[0]);
    const kind =
      quoted || /^[a-zA-Z_]/.test(raw)
        ? 'id'
        : raw[0] === "'"
          ? 'string'
          : /^-?\d/.test(raw)
            ? 'number'
            : 'symbol';
    const value = quoted ? raw.slice(1, -1).replaceAll(raw[0].repeat(2), raw[0]) : raw;
    output.push({ raw, value, kind });
  }
  return output;
}
