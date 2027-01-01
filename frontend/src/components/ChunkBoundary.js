import React from 'react';

const isChunkError = (error) =>
  error?.name === 'ChunkLoadError' || /Loading (CSS )?chunk [\w-]+ failed/i.test(error?.message || '');

// A part of the application that could not be downloaded (weak network or a newer deployment)
// shows a message in its place. Reloading is always the user's decision, never automatic.
export default class ChunkBoundary extends React.Component {
  state = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isChunkError(error)) throw error;
    return (
      <div role="alert" className="p-6 text-center text-sm text-slate-600">
        <p>This part could not be loaded. Check your internet connection, then reload.</p>
        <p dir="rtl">یہ حصہ لوڈ نہیں ہو سکا۔ انٹرنیٹ چیک کر کے صفحہ دوبارہ لوڈ کریں۔</p>
        <button type="button" className="mt-2 rounded bg-blue-600 px-4 py-2 text-white" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
