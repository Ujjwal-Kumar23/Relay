import { Component } from 'react'

export class WorkspaceError extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidUpdate(previous) {
    if (this.state.failed && previous.path !== this.props.path) this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <section className="page" role="alert">
      <h1>This page couldn’t load</h1>
      <p>Reload Relay to restore your session and reconnect.</p>
      <button className="primary" onClick={() => window.location.reload()}>Reload Relay</button>
    </section>
  }
}
