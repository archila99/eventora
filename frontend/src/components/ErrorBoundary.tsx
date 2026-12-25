import { Component } from "react";
import { Alert } from "./ui/alert";
import { Button } from "./ui/button";

/** Keeps the header usable when a page fails, for example because its code could not be downloaded. Another `page` gets a new chance. */
export class ErrorBoundary extends Component<{ page: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  componentDidUpdate(before: { page: string }) { if (this.state.failed && before.page !== this.props.page) this.setState({ failed: false }); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page space-y-4 py-10">
        <Alert kind="danger">This page could not be shown. Check your connection, then load it again.</Alert>
        <Button onClick={() => window.location.reload()}>Load again</Button>
      </div>
    );
  }
}
