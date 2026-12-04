import { Component, type ReactNode } from 'react'

type Props = {
  /** Shown instead of the children after a crash; `retry` mounts them afresh */
  fallback: (retry: () => void) => ReactNode
  children: ReactNode
}

/** Keeps a crash in one part of the app from blanking the whole page */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error(error)
  }

  render() {
    if (this.state.failed) return this.props.fallback(() => this.setState({ failed: false }))
    return this.props.children
  }
}
