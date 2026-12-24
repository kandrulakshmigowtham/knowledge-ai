import { Component } from 'react';

// Catches a crash inside a screen and shows a message instead of a blank page.
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('Screen crashed:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        <p className="font-semibold">Something went wrong while showing this page.</p>
        <p className="mt-1">
          Your saved knowledge is safe.{' '}
          <button type="button" className="font-medium underline" onClick={() => window.location.reload()}>
            Reload the page
          </button>{' '}
          to try again.
        </p>
      </div>
    );
  }
}
