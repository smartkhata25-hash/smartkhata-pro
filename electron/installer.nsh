; Smart Khata Windows installer guard: never replace a newer installed version with an older installer.
; Local encrypted offline data lives in the user profile and is never removed by install or uninstall
; (deleteAppDataOnUninstall is false), so a refused downgrade leaves the installed app and its data unchanged.
!include "WordFunc.nsh"

!macro customInit
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayVersion"
  StrCmp $R0 "" smartkhata_version_ok
  ${VersionCompare} "${VERSION}" "$R0" $R1
  ; $R1 = 2 when this installer's version is lower than the installed version.
  StrCmp $R1 "2" 0 smartkhata_version_ok
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "A newer Smart Khata version ($R0) is already installed. This older installer (${VERSION}) cannot replace it. Your data is unchanged. Download the latest version from the website."
    SetErrorLevel 3
    Quit
  smartkhata_version_ok:
!macroend
