import { StrictMode, Component } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main style={{ padding: '3rem', fontFamily: 'system-ui', maxWidth: 700 }}>
          <h1>QueryLens could not display this session.</h1>
          <p>
            A saved browser report may be damaged. Clear QueryLens data and reload to start a fresh
            workspace. Exported files are unaffected.
          </p>
          <button
            onClick={() => {
              localStorage.removeItem('querylens:history:v1');
              localStorage.removeItem('querylens:draft:v1');
              location.reload();
            }}
          >
            Clear QueryLens session & reload
          </button>
        </main>
      );
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
