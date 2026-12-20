import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-ground text-white flex flex-col items-center justify-center p-6 text-center">
          <div className="w-16 h-16 rounded-full bg-accent/20 text-accent flex items-center justify-center mb-4">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold uppercase tracking-wider mb-2 font-mono">
            Playback State Notice
          </h1>
          <p className="text-sm text-zinc-400 max-w-md mb-6 leading-relaxed">
            A temporary component error occurred. Click below to refresh the audio state without losing your learning hours.
          </p>
          <div className="bg-white/[0.05] p-4 rounded-lg border border-white/10 text-xs font-mono text-zinc-400 max-w-lg mb-6 text-left break-all">
            {this.state.error?.message || "Unknown rendering exception"}
          </div>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2.5 rounded-full bg-accent hover:bg-accent-press text-on-accent text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer shadow-lg"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Reload Application</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
