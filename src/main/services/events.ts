// App-wide change signals, kept separate so services can share them without
// importing each other.
import { EventEmitter } from 'node:events'

export const postEvents = new EventEmitter() // 'changed' (projectId): a project's inbox changed
