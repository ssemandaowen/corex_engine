import { Component, type ErrorInfo, type ReactNode } from "react";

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
        <section className="page">
          <div className="empty-panel" role="alert">
            <h2>This section could not be rendered</h2>
            <p className="boundary-error-detail">{this.state.message}</p>
            <button className="secondary-button" onClick={() => this.setState({ failed: false, message: "" })}>Retry section</button>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}
