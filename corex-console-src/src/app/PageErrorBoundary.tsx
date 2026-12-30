import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props {
  children: ReactNode;
  pageName: string;
}

interface State {
  failed: boolean;
  message: string;
}

export class PageErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { failed: true, message: error.message || "Unexpected rendering error." };
  }

  componentDidUpdate(previous: Props) {
    if (previous.pageName !== this.props.pageName && this.state.failed) {
      this.setState({ failed: false, message: "" });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("CoreX page boundary caught an error", {
      page: this.props.pageName,
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  render() {
    if (this.state.failed) {
      return (
        <section className="cx-page-scroll p-6 lg:p-8 flex items-center justify-center">
          <div
            className="max-w-[480px] w-full p-6 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] text-center grid gap-3 justify-items-center"
            role="alert"
          >
            <span className="w-10 h-10 rounded-full flex items-center justify-center bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]">
              <AlertTriangle size={20} />
            </span>
            <h2 className="m-0 text-[15px] font-semibold text-[var(--cx-text)]">
              This section could not be rendered
            </h2>
            <p className="m-0 text-[12px] text-[var(--cx-text-muted)] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              className="cx-btn-secondary mt-1"
              onClick={() => this.setState({ failed: false, message: "" })}
            >
              <RotateCcw size={13} /> Retry section
            </button>
          </div>
        </section>
      );
    }

    return this.props.children;
  }
}
