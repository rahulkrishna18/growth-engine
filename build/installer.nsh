; Windows installer additions (electron-builder NSIS, see electron-builder.yml).
;
; The app keeps running in the notification area when its window is closed,
; and it runs background processes (the automation host and one worker per
; platform), all as "Growth Engine.exe". While any of them runs, its
; files are locked and the old version cannot be removed, so the installer
; and the uninstaller close them first. Data in %APPDATA% is not touched.

!macro geCloseApp
  DetailPrint "Closing Growth Engine if it is running..."
  nsExec::Exec 'taskkill /F /T /IM "Growth Engine.exe"'
  Pop $0
  Sleep 1500
!macroend

!macro customInit
  !insertmacro geCloseApp
!macroend

!macro customUnInit
  !insertmacro geCloseApp
!macroend
