// Entry point. The same bundle runs as the app, or (JSD_AUTOMATION_HOST=1)
// as the background automation host (host.ts), like the POC's main.js.
import { app } from 'electron'
import { runApp } from './app'
import { runHost } from './host'

app.setName('Growth Engine')

if (process.env.JSD_AUTOMATION_HOST === '1') {
  runHost()
} else {
  // Tests point the app at a throwaway data folder.
  if (process.env.JSD_USER_DATA) app.setPath('userData', process.env.JSD_USER_DATA)
  runApp()
}
