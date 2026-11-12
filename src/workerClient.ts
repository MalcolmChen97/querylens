import type { WorkerMessage, WorkerTask } from './types';

export function startTask(
  task: WorkerTask,
  onMessage: (message: WorkerMessage) => void,
): () => void {
  const worker = new Worker(new URL('./engine/worker.ts', import.meta.url), { type: 'module' });
  let active = true;
  const stop = () => {
    active = false;
    clearTimeout(timer);
    worker.terminate();
  };
  const fail = (message: string) => {
    if (!active) return;
    stop();
    onMessage({ type: 'error', message });
  };
  const timer = setTimeout(
    () =>
      fail('The operation reached the 30-second limit. Use a smaller file or simplify the query.'),
    30000,
  );
  worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
    if (!active) return;
    if (event.data.type !== 'progress') stop();
    onMessage(event.data);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    fail('The SQLite worker stopped. Try a smaller file or reload the workspace.');
  };
  worker.postMessage(task);
  return stop;
}
