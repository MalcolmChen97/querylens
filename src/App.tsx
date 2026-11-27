import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Database,
  FileUp,
  Play,
  Square,
  History,
  BookOpen,
  Download,
  ChevronDown,
} from 'lucide-react';
import { experiments, schema } from './data/experiments';
import { Evidence } from './components/Evidence';
import { WorkloadEvidence } from './components/WorkloadEvidence';
import { WorkloadEditor } from './components/WorkloadEditor';
import { ScenarioControls } from './components/ScenarioControls';
import { Method, RunHistory } from './components/Reference';
import { DataImport } from './components/DataImport';
import { IndexBuilder } from './components/IndexBuilder';
import { SchemaTree } from './components/SchemaTree';
import { isReport, parseStored, sameConfig, serialize, formatBytes } from './reporting';
import { quoteIdentifier } from './engine/imports';
import { startTask } from './workerClient';
import { isWorkloadReport } from './types';
import type {
  ComparisonReport,
  DatabaseAsset,
  Parameters,
  RunConfig,
  Scale,
  TableInfo,
} from './types';
import './style.css';

const DEFAULT: RunConfig = {
  experiment: experiments[0].id,
  title: experiments[0].short,
  sql: experiments[0].sql,
  indexes: experiments[0].indexes,
  scale: 50000,
  repetitions: 15,
};
const HISTORY_KEY = 'querylens:history:v1',
  DRAFT_KEY = 'querylens:draft:v1';
function restoreReports(): ComparisonReport[] {
  try {
    const stored = parseStored(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(stored)
      ? stored
          .filter(isReport)
          .filter(
            (item) =>
              !isWorkloadReport(item) &&
              !item.source &&
              !item.config.sourceId &&
              !item.config.sessionOnly &&
              !item.config.workload &&
              !Object.keys(item.config.parameters ?? {}).length,
          )
          .slice(0, 5)
      : [];
  } catch {
    return [];
  }
}
function restoreDraft(): RunConfig {
  try {
    const value = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as RunConfig | null;
    if (
      value &&
      !value.sourceId &&
      !value.sessionOnly &&
      !value.workload &&
      !Object.keys(value.parameters ?? {}).length &&
      typeof value.title === 'string' &&
      experiments.some((item) => item.id === value.experiment) &&
      typeof value.sql === 'string' &&
      typeof value.indexes === 'string' &&
      [10000, 50000, 100000].includes(value.scale) &&
      [7, 15, 25].includes(value.repetitions)
    )
      return value;
  } catch {
    /* Storage is optional. */
  }
  return DEFAULT;
}
const sampleTables = (scale: Scale): TableInfo[] =>
  schema.map((table) => ({
    name: table.name,
    kind: 'table',
    rows: table.name === 'orders' ? scale : table.name === 'customers' ? 1000 : 200,
    indexes: [],
    columns: table.columns.map((column) => ({
      name: column.split(' ')[0],
      type: column.split(' ')[1],
      notNull: true,
      primaryKey: column.includes('PRIMARY KEY'),
    })),
  }));
const tableQuery = (table: TableInfo): string => {
  const keys = table.columns.filter((column) => column.primaryKey);
  const order = (keys.length ? keys : table.columns)
    .map((column) => quoteIdentifier(column.name))
    .join(', ');
  return `SELECT *\nFROM ${quoteIdentifier(table.name)}${order ? `\nORDER BY ${order}` : ''}\nLIMIT 100;`;
};

export default function App() {
  const [config, setConfig] = useState<RunConfig>(restoreDraft);
  const [asset, setAsset] = useState<DatabaseAsset | null>(null);
  const [selected, setSelected] = useState('orders');
  const [view, setView] = useState<'workbench' | 'history' | 'method'>('workbench');
  const [importOpen, setImportOpen] = useState(false);
  const [reports, setReports] = useState<ComparisonReport[]>(restoreReports);
  const [report, setReport] = useState<ComparisonReport | null>(null);
  const [editorError, setEditorError] = useState('');
  const [parameterDraft, setParameterDraft] = useState<string | null>(null);
  const [parameterError, setParameterError] = useState('');
  const [editorKey, setEditorKey] = useState(0);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ text: '', percent: 0 });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const stop = useRef<(() => void) | null>(null);
  const tables = asset?.info.tables ?? sampleTables(config.scale);
  const currentTable = tables.find((table) => table.name === selected) ?? tables[0];
  const experiment = experiments.find((item) => item.id === config.experiment) ?? experiments[0];
  const unavailable = Boolean(config.sourceId && config.sourceId !== asset?.info.id);

  useEffect(() => () => stop.current?.(), []);
  useEffect(() => {
    try {
      if (asset || config.sourceId || config.sessionOnly) localStorage.removeItem(DRAFT_KEY);
      else localStorage.setItem(DRAFT_KEY, JSON.stringify(config));
    } catch {
      setStorageWarning('Browser storage is unavailable. Reports can still be downloaded.');
    }
  }, [config, asset]);
  useEffect(() => {
    try {
      localStorage.setItem(
        HISTORY_KEY,
        serialize(reports.filter((item) => !item.source && !item.config.sessionOnly).slice(0, 5)),
      );
    } catch {
      setStorageWarning('Reports could not be saved locally. Export a report to keep a copy.');
    }
  }, [reports]);

  const cancel = useCallback(() => {
    if (!stop.current) return;
    stop.current();
    stop.current = null;
    setRunning(false);
    setNotice('Comparison cancelled.');
  }, []);
  const run = useCallback(() => {
    if (stop.current || unavailable || importOpen || editorError || parameterError) return;
    setRunning(true);
    setError('');
    setNotice('');
    setView('workbench');
    setProgress({ text: 'Starting comparison', percent: 0 });
    try {
      stop.current = startTask({ type: 'run', config, asset: asset ?? undefined }, (message) => {
        if (message.type === 'progress') {
          setProgress({ text: message.text, percent: message.percent });
          return;
        }
        stop.current = null;
        setRunning(false);
        if (message.type === 'error') setError(message.message);
        else if (message.type === 'result') {
          setReport(message.report);
          setNotice('Comparison complete.');
          setReports((old) => [message.report, ...old].slice(0, 5));
        }
      });
    } catch {
      setRunning(false);
      setError('The worker could not start. Reload QueryLens in a current browser.');
    }
  }, [asset, config, unavailable, importOpen, editorError, parameterError]);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        run();
      }
      if (event.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [run, cancel]);

  function loadAsset(next: DatabaseAsset) {
    resetEditors();
    const first = next.info.tables.find((table) => table.kind === 'table') ?? next.info.tables[0];
    setAsset(next);
    setSelected(first.name);
    setImportOpen(false);
    setView('workbench');
    setError('');
    setNotice('');
    setReport(null);
    setConfig((old) => ({
      ...old,
      sourceId: next.info.id,
      experiment: 'custom',
      title: next.info.name,
      sql: tableQuery(first),
      indexes: '',
      workload: undefined,
      parameters: undefined,
    }));
  }
  function loadExample(id: string) {
    resetEditors();
    const next = experiments.find((item) => item.id === id)!;
    setAsset(null);
    setSelected('orders');
    setError('');
    setNotice('');
    setImportOpen(false);
    setView('workbench');
    setConfig((old) => ({
      ...old,
      sourceId: undefined,
      experiment: next.id,
      title: next.short,
      sql: next.sql,
      indexes: next.indexes,
      workload: undefined,
      parameters: undefined,
      sessionOnly: undefined,
    }));
  }
  function resetEditors() {
    setEditorKey((old) => old + 1);
    setEditorError('');
    setParameterDraft(null);
    setParameterError('');
  }
  function mode(workload: boolean) {
    if (Boolean(config.workload) === workload) return;
    resetEditors();
    setConfig((old) => ({
      ...old,
      sessionOnly: workload ? true : old.sessionOnly,
      workload: workload
        ? [
            {
              id: crypto.randomUUID(),
              name: 'Query 1',
              sql: old.sql,
              cases: [
                { id: 'default', label: 'Default', frequency: 1, parameters: old.parameters ?? {} },
              ],
            },
          ]
        : undefined,
    }));
  }
  function exportDatabase() {
    if (!asset) return;
    const url = URL.createObjectURL(
      new Blob([Uint8Array.from(asset.bytes).buffer], { type: 'application/vnd.sqlite3' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download =
      asset.info.name
        .replace(/\.[^.]+$/, '')
        .replace(/[^\p{L}\p{N}_-]/gu, '_')
        .slice(0, 80) + '.sqlite';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link" tabIndex={0}>
        Skip to workspace
      </a>
      <header className="app-header">
        <a className="brand" href="#main" onClick={() => setView('workbench')}>
          <Database size={20} />
          QueryLens
        </a>
        <nav aria-label="Workspace">
          <button
            aria-current={view === 'workbench' ? 'page' : undefined}
            onClick={() => setView('workbench')}
          >
            Workbench
          </button>
          <button
            aria-current={view === 'history' ? 'page' : undefined}
            onClick={() => setView('history')}
          >
            <History size={15} />
            History {reports.length > 0 && <span>{reports.length}</span>}
          </button>
          <button
            aria-current={view === 'method' ? 'page' : undefined}
            onClick={() => setView('method')}
          >
            <BookOpen size={15} />
            Method
          </button>
        </nav>
        <span className="engine-label">SQLite · local</span>
      </header>
      <div className="workspace-shell">
        <aside className="database-sidebar" aria-label="Database navigation">
          <div className="sidebar-title">
            <h2>Database</h2>
            <button
              className="icon-button"
              aria-label="Import database or dataset"
              disabled={running}
              onClick={() => {
                setImportOpen(true);
                setView('workbench');
              }}
            >
              <FileUp size={16} />
            </button>
          </div>
          <div className="source-name" title={asset?.info.name ?? 'Commerce example'}>
            <Database size={16} />
            <strong>{asset?.info.name ?? 'Commerce example'}</strong>
          </div>
          <div className="source-meta">
            {asset
              ? `${formatBytes(asset.info.bytes)} · session only`
              : `${config.scale.toLocaleString('en-US')} orders · example`}
          </div>
          <button
            className="import-button"
            disabled={running}
            onClick={() => {
              setImportOpen(true);
              setView('workbench');
            }}
          >
            <FileUp size={15} />
            Import data
          </button>
          {!asset && (
            <label className="scale-control">
              Rows
              <select
                aria-label="Dataset"
                value={config.scale}
                disabled={running}
                onChange={(event) =>
                  setConfig((old) => ({ ...old, scale: Number(event.target.value) as Scale }))
                }
              >
                <option value={10000}>10,000</option>
                <option value={50000}>50,000</option>
                <option value={100000}>100,000</option>
              </select>
            </label>
          )}
          <SchemaTree
            tables={tables}
            selected={selected}
            select={(table) => setSelected(table.name)}
          />
          {currentTable && (
            <button
              className="quiet-button preview-table"
              disabled={running}
              onClick={() => {
                setConfig((old) => ({ ...old, sql: tableQuery(currentTable) }));
                setView('workbench');
              }}
            >
              Preview selected table
            </button>
          )}
          {asset && (
            <button className="quiet-button" onClick={exportDatabase}>
              <Download size={14} />
              Save database copy
            </button>
          )}
          <details className="examples-list">
            <summary>
              Examples
              <ChevronDown size={13} />
            </summary>
            {experiments.map((item) => (
              <button
                key={item.id}
                disabled={running}
                onClick={() => loadExample(item.id)}
                aria-current={!asset && config.experiment === item.id ? 'true' : undefined}
              >
                {item.short}
              </button>
            ))}
          </details>
        </aside>
        <main id="main" tabIndex={-1}>
          {storageWarning && (
            <div className="notice warning" role="status">
              {storageWarning}
            </div>
          )}
          {view === 'workbench' && (
            <>
              <div className="workspace-heading">
                <h1>SQL workbench</h1>
              </div>
              <div className="workspace-tools">
                <div className="mode-switch" aria-label="Comparison mode">
                  <button
                    disabled={running || importOpen}
                    aria-pressed={!config.workload}
                    onClick={() => mode(false)}
                  >
                    Single query
                  </button>
                  <button
                    disabled={running || importOpen}
                    aria-pressed={Boolean(config.workload)}
                    onClick={() => mode(true)}
                  >
                    Workload
                  </button>
                </div>
                <ScenarioControls
                  config={config}
                  asset={asset}
                  disabled={running || importOpen || Boolean(editorError || parameterError)}
                  apply={(next) => {
                    resetEditors();
                    setConfig(next);
                    if (!next.sourceId) {
                      setAsset(null);
                      setSelected('orders');
                    }
                    setReport(null);
                    setError('');
                    setNotice('Scenario applied. Review settings, then run.');
                  }}
                />
              </div>
              {importOpen && (
                <DataImport current={asset} loaded={loadAsset} close={() => setImportOpen(false)} />
              )}
              {asset?.info.warnings.map((warning) => (
                <div key={warning} className="notice warning" role="status">
                  {warning}
                </div>
              ))}
              {unavailable && (
                <div role="alert" className="notice warning">
                  This report uses a file that is no longer loaded. Import it again to run another
                  comparison.
                </div>
              )}
              {config.workload && (
                <WorkloadEditor
                  key={editorKey}
                  queries={config.workload}
                  change={(workload) =>
                    setConfig((old) => ({ ...old, workload, sessionOnly: true }))
                  }
                  invalid={setEditorError}
                  disabled={running || importOpen}
                />
              )}
              <fieldset
                disabled={running || importOpen}
                className={`editor-grid ${config.workload ? 'workload-indexes' : ''}`}
              >
                {!config.workload && (
                  <section className="editor-panel">
                    <div className="editor-heading">
                      <label htmlFor="sql">SQL query</label>
                      <span>Read-only</span>
                    </div>
                    <textarea
                      id="sql"
                      aria-label="SQL query"
                      value={config.sql}
                      onChange={(event) =>
                        setConfig((old) => ({ ...old, sql: event.target.value }))
                      }
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="off"
                    />
                  </section>
                )}
                <section className="editor-panel">
                  <div className="editor-heading">
                    <label htmlFor="indexes">Candidate indexes</label>
                    <IndexBuilder
                      key={asset?.info.id ?? 'sample'}
                      tables={tables}
                      disabled={running || importOpen}
                      add={(sql) =>
                        setConfig((old) => ({
                          ...old,
                          indexes: [old.indexes.trim(), sql].filter(Boolean).join('\n\n'),
                        }))
                      }
                    />
                  </div>
                  <textarea
                    id="indexes"
                    aria-label="Candidate indexes"
                    placeholder={'CREATE INDEX index_name\nON table_name (column_name);'}
                    value={config.indexes}
                    onChange={(event) =>
                      setConfig((old) => ({ ...old, indexes: event.target.value }))
                    }
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                  />
                </section>
              </fieldset>
              {!config.workload && (
                <details className="parameter-editor">
                  <summary>Parameters</summary>
                  <label htmlFor="parameters">Named values as a JSON object</label>
                  <textarea
                    id="parameters"
                    aria-label="Query parameters"
                    spellCheck={false}
                    disabled={running || importOpen}
                    value={parameterDraft ?? serialize(config.parameters ?? {})}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setParameterDraft(raw);
                      try {
                        const parameters = JSON.parse(raw);
                        if (
                          !parameters ||
                          typeof parameters !== 'object' ||
                          Array.isArray(parameters)
                        )
                          throw new Error('Use a JSON object.');
                        setConfig((old) => ({
                          ...old,
                          parameters: parameters as Parameters,
                          sessionOnly: true,
                        }));
                        setParameterError('');
                      } catch {
                        setParameterError('Parameters must be a valid JSON object.');
                      }
                    }}
                  />
                  {parameterError && (
                    <p className="notice error" role="alert">
                      {parameterError}
                    </p>
                  )}
                </details>
              )}
              <div className="run-toolbar">
                <div className="run-actions">
                  {running ? (
                    <button className="primary-button" onClick={cancel}>
                      <Square size={14} />
                      Cancel comparison
                    </button>
                  ) : (
                    <button
                      className="primary-button"
                      disabled={importOpen || unavailable || Boolean(editorError || parameterError)}
                      onClick={run}
                    >
                      <Play size={14} fill="currentColor" />
                      Run comparison<kbd>Ctrl ↵</kbd>
                    </button>
                  )}
                  <label className="samples-control">
                    Samples
                    <select
                      aria-label="Samples"
                      value={config.repetitions}
                      disabled={running}
                      onChange={(event) =>
                        setConfig((old) => ({
                          ...old,
                          repetitions: Number(event.target.value) as RunConfig['repetitions'],
                        }))
                      }
                    >
                      <option value={7}>7 pairs</option>
                      <option value={15}>15 pairs</option>
                      <option value={25}>25 pairs</option>
                    </select>
                  </label>
                </div>
                <button
                  className="quiet-button"
                  disabled={running || importOpen}
                  onClick={() => {
                    resetEditors();
                    setConfig((old) => ({
                      ...old,
                      sql: asset ? tableQuery(currentTable) : experiment.sql,
                      indexes: asset ? '' : experiment.indexes,
                      workload: undefined,
                      parameters: undefined,
                    }));
                    setError('');
                    setNotice('SQL reset.');
                  }}
                >
                  {config.workload ? 'Reset workload' : 'Reset SQL'}
                </button>
              </div>
              <div className="run-status" role="status" aria-live="polite">
                {running ? (
                  <div className="progress-block">
                    <span>{progress.text}</span>
                    <progress max={100} value={progress.percent} aria-label="Comparison progress" />
                  </div>
                ) : (
                  notice
                )}
              </div>
              {error && (
                <div className="notice error" role="alert">
                  {error}
                </div>
              )}
              {report ? (
                isWorkloadReport(report) ? (
                  <WorkloadEvidence
                    report={report}
                    stale={
                      !sameConfig(config, report.config) ||
                      (report.source?.id ?? '') !== (asset?.info.id ?? '')
                    }
                  />
                ) : (
                  <Evidence
                    key={report.id}
                    report={report}
                    stale={
                      !sameConfig(config, report.config) ||
                      (report.source?.id ?? '') !== (asset?.info.id ?? '')
                    }
                  />
                )
              ) : (
                <div className="results-empty">
                  <h2>No comparison yet</h2>
                  <p>Run your query to compare plans and measurements.</p>
                </div>
              )}
            </>
          )}
          {view === 'method' && <Method />}
          {view === 'history' && (
            <RunHistory
              reports={reports}
              open={(item) => {
                if (running) return;
                setReport(item);
                setConfig(item.config);
                resetEditors();
                if (!item.source) setAsset(null);
                setView('workbench');
              }}
              clear={() => {
                setReports([]);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
