/// <reference lib="webworker" />
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { runExperiment } from './run';
import { runWorkload } from './workload';
import { importCsv, loadSqlite, parseCsv } from './imports';
import type { WorkerTask, WorkerMessage } from '../types';

self.onmessage = async (event: MessageEvent<WorkerTask>) => {
  const send = (message: WorkerMessage) => self.postMessage(message);
  try {
    const task = event.data;
    send({ type: 'progress', text: 'Preparing SQLite', percent: 1 });
    if (task.type === 'csv-preview') {
      const parsed = parseCsv(task.bytes, task.delimiter);
      send({
        type: 'preview',
        preview: {
          columns: parsed.columns,
          rows: parsed.rows,
          count: parsed.count,
          delimiter: parsed.delimiter,
        },
      });
      return;
    }
    const SQL = await initSqlJs({ locateFile: () => wasmUrl });
    if (task.type === 'sqlite')
      send({ type: 'loaded', asset: await loadSqlite(SQL, task.bytes, task.name) });
    else if (task.type === 'csv-import')
      send({
        type: 'loaded',
        asset: await importCsv(SQL, task.bytes, task.name, task.options, task.base),
      });
    else
      send({
        type: 'result',
        report: (task.config.workload ? runWorkload : runExperiment)(
          SQL,
          task.config,
          (text, percent) => send({ type: 'progress', text, percent }),
          navigator.userAgent,
          __SQLJS_VERSION__,
          task.asset,
        ),
      });
  } catch (error) {
    send({
      type: 'error',
      message:
        error instanceof Error ? error.message : 'The experiment could not finish. Try again.',
    });
  }
};
