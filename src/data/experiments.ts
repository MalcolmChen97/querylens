export const experiments = [
  {
    id: 'lookup',
    title: 'Find a customer’s orders',
    short: 'Selective lookup',
    description:
      'A selective filter is a good starting point. Compare a full table scan with an index that narrows the search.',
    lesson:
      'An index trades extra storage and write work for a smaller search space. The benefit depends on how many rows match.',
    sql: 'SELECT id, created_at, total_cents\nFROM orders\nWHERE customer_id = 42\nORDER BY id;',
    indexes: 'CREATE INDEX idx_orders_customer\nON orders(customer_id);',
  },
  {
    id: 'covering',
    title: 'Read directly from an index',
    short: 'Covering index',
    description:
      'Filter and sort a customer’s orders while keeping every requested column inside one composite index.',
    lesson:
      'A covering index can answer a query without reading the table. Column order matters: equality columns come before the ordering column here.',
    sql: 'SELECT created_at, total_cents\nFROM orders\nWHERE customer_id = 42\nORDER BY created_at DESC, total_cents DESC;',
    indexes:
      'CREATE INDEX idx_orders_covering\nON orders(customer_id, created_at DESC, total_cents DESC);',
  },
  {
    id: 'sorting',
    title: 'Skip the temporary sort',
    short: 'Ordered retrieval',
    description:
      'Retrieve the latest orders in a stable order. Look for a temporary B-tree in the baseline plan.',
    lesson:
      'A matching index can deliver rows in the requested order and stop at LIMIT. A scan using an index is still a scan; read the full plan detail.',
    sql: 'SELECT id, created_at, total_cents\nFROM orders\nORDER BY created_at DESC, id DESC\nLIMIT 100;',
    indexes: 'CREATE INDEX idx_orders_recent\nON orders(created_at DESC, id DESC);',
  },
  {
    id: 'join',
    title: 'Filter before joining',
    short: 'Join & aggregate',
    description:
      'Summarize paid orders for one customer. Observe how the planner chooses the nested-loop access paths.',
    lesson:
      'Indexes affect the available access paths. The optimizer still chooses the join order; a query plan is not a timeline.',
    sql: "SELECT c.name, COUNT(*) AS order_count,\n       SUM(o.total_cents) AS revenue_cents\nFROM customers AS c\nJOIN orders AS o ON o.customer_id = c.id\nWHERE c.id = 42 AND o.status = 'paid'\nGROUP BY c.id, c.name;",
    indexes:
      'CREATE INDEX idx_orders_customer_status\nON orders(customer_id, status, total_cents);',
  },
  {
    id: 'partial',
    title: 'Index only the rows you need',
    short: 'Partial index',
    description:
      'A small share of orders are pending. Build an index containing only those rows and retrieve the newest ones.',
    lesson:
      'A partial index can be smaller than a full index, but it only helps queries whose predicate implies the index condition.',
    sql: "SELECT id, created_at, total_cents\nFROM orders\nWHERE status = 'pending'\nORDER BY created_at DESC, id DESC\nLIMIT 100;",
    indexes:
      "CREATE INDEX idx_orders_pending\nON orders(created_at DESC, id DESC)\nWHERE status = 'pending';",
  },
] as const;

export const schema = [
  {
    name: 'orders',
    count: 'Selected scale',
    columns: [
      'id INTEGER PRIMARY KEY',
      'customer_id INTEGER → customers.id',
      'product_id INTEGER → products.id',
      'status TEXT',
      'created_at TEXT (ISO date)',
      'total_cents INTEGER',
    ],
  },
  {
    name: 'customers',
    count: '1,000 rows',
    columns: ['id INTEGER PRIMARY KEY', 'name TEXT', 'country TEXT'],
  },
  {
    name: 'products',
    count: '200 rows',
    columns: ['id INTEGER PRIMARY KEY', 'name TEXT', 'category TEXT'],
  },
];
