// The system the window runs on, for wording ("this Mac" / "this PC").
import { FILE_MANAGER, KEY_STORE, SYSTEM_NAME, THIS_COMPUTER, osOf } from '@shared/platform'

export const OS = osOf(/Windows/.test(navigator.userAgent) ? 'win32' : 'darwin')
export const thisComputer = THIS_COMPUTER[OS]
export const systemName = SYSTEM_NAME[OS]
export const fileManager = FILE_MANAGER[OS]
export const keyStore = KEY_STORE[OS]
