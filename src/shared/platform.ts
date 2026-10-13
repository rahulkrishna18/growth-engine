// Words for the computer the app runs on: macOS or Windows. The main process
// passes process.platform; the window passes what its user agent says.
export type Os = 'mac' | 'windows'
export const osOf = (platform: string): Os => (platform === 'win32' ? 'windows' : 'mac')

export const THIS_COMPUTER: Record<Os, string> = { mac: 'this Mac', windows: 'this PC' }
export const SYSTEM_NAME: Record<Os, string> = { mac: 'macOS', windows: 'Windows' }
export const FILE_MANAGER: Record<Os, string> = { mac: 'Finder', windows: 'File Explorer' }
// What Electron's safeStorage encrypts with on each system.
export const KEY_STORE: Record<Os, string> = { mac: 'the macOS Keychain', windows: 'Windows data protection' }
