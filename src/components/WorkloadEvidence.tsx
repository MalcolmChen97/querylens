import { useState } from 'react';
import type { WorkloadReport } from '../types';
import { Evidence } from './Evidence';
import { downloadReport, formatBytes, formatMs } from '../reporting';

export function WorkloadEvidence({ report, stale }: { report: WorkloadReport; stale: boolean }) {
  const [selected, setSelected] = useState(0);
  const current = report.cases[selected],
    summary = report.summary;
  return (
    <section className="workload-evidence" aria-label="Workload report">
      <div className="report-heading">
        <h2>Workload comparison</h2>
        <div className="export-actions">
          <button aria-label="Export workload JSON" onClick={() => downloadReport(report, 'json')}>
            JSON
          </button>
          <button onClick={() => downloadReport(report, 'md')}>Markdown</button>
        </div>
      </div>
      {stale && (
        <div className="notice warning" role="status">
          Settings changed. Run again to update this workload.
        </div>
      )}
      {summary ? (
        <p className="weighted-summary">
          Weighted mean:{' '}
          <strong>
            {formatMs(summary.baseline)} → {formatMs(summary.candidate)} ms / execution
          </strong>{' '}
          · {summary.frequency.toLocaleString('en-US')} declared executions
          {summary.ratio
            ? ` · baseline / candidate ${summary.ratio.toFixed(2)}×`
            : ' · ratio below timer resolution'}
        </p>
      ) : (
        <div className="notice warning" role="status">
          Aggregate unavailable. Resolve failed or mismatched cases before claiming an improvement.
        </div>
      )}
      <p className="fine-print">
        Weighted from case medians and declared frequencies; not an actual production replay. Index
        build: {formatMs(report.costs.buildMs)} ms · database{' '}
        {formatBytes(report.costs.baselineBytes)} → {formatBytes(report.costs.candidateBytes)}.
      </p>
      <div className="table-scroll">
        <table>
          <caption>
            Each case is measured independently. Select a case for its plans, rows and samples.
          </caption>
          <thead>
            <tr>
              <th scope="col">Query / case</th>
              <th scope="col">Frequency</th>
              <th scope="col">Baseline ms</th>
              <th scope="col">Candidate ms</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {report.cases.map((item, i) => (
              <tr
                key={item.queryId + '-' + item.caseId}
                className={selected === i ? 'selected-case' : ''}
              >
                <th scope="row">
                  <button aria-pressed={selected === i} onClick={() => setSelected(i)}>
                    {item.queryName} / {item.label}
                  </button>
                </th>
                <td>{item.frequency}</td>
                <td>{item.report ? formatMs(item.report.baseline.stats.median) : '—'}</td>
                <td>{item.report ? formatMs(item.report.candidate.stats.median) : '—'}</td>
                <td>
                  {item.error
                    ? 'Error'
                    : !item.report?.equivalent
                      ? 'Mismatch'
                      : item.report.candidate.stats.median > item.report.baseline.stats.median
                        ? 'Slower'
                        : 'Equal results'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {current.error ? (
        <div className="notice error" role="alert">
          {current.queryName} / {current.label}: {current.error}
        </div>
      ) : (
        current.report && <Evidence key={current.report.id} report={current.report} stale={false} />
      )}
      <details className="report-method">
        <summary>Workload method</summary>
        <ul>
          {report.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
