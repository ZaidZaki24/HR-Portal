import React from "react";
import { TriangleAlert } from "lucide-react";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-12 max-w-xl rounded-2xl border border-slate-100 bg-white p-10 text-center shadow-card">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-500">
            <TriangleAlert size={22} />
          </span>
          <h2 className="mt-4 text-lg font-bold tracking-tight text-zinc-900">Something went wrong displaying this view</h2>
          <p className="mt-2 text-sm leading-relaxed text-zinc-500">
            {this.state.error?.message || "An unexpected error occurred while rendering this component."}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            {this.props.onReset && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                  this.props.onReset();
                }}
                className="rounded-full bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800"
              >
                Return to dashboard
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-zinc-700 transition hover:bg-slate-50"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
