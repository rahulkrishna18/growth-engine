// A screen that fails to draw shows what happened and a way back, instead of
// leaving the whole window blank. Other screens keep working.
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Notice, Button } from './ui'

export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error): { error: Error } { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    // The main process writes renderer errors to the app log.
    console.error(`[${this.props.name}] ${error.message}${info.componentStack ? `\n${info.componentStack.trim().split('\n').slice(0, 4).join('\n')}` : ''}`)
  }
  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div data-screen-error={this.props.name}>
        <Notice tone="bad" actions={<Button variant="secondary" onClick={() => this.setState({ error: null })}>Try again</Button>}>
          This screen ran into a problem and could not be shown: {this.state.error.message}. Your data is safe; other screens still work. The details are in the app log.
        </Notice>
      </div>
    )
  }
}
