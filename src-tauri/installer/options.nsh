; Load this file as UTF-8. Tauri's current-user installer already handles
; Restart Manager, WebView2, Start menu and opt-in removal of BUNDLEID data.
!include nsDialogs.nsh
!define TOSEN_RUN "Software\Microsoft\Windows\CurrentVersion\Run"
Var TosenStartupControl
Var TosenStartupValue
LangString TosenAuto 1058 "Запускати разом із Windows"
LangString TosenAuto 1033 "Start with Windows"
LangString TosenLaunch 1058 "Запустити після встановлення"
LangString TosenLaunch 1033 "Launch after installation"

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_RUN_TEXT "$(TosenLaunch)"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW TosenFinishShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE TosenFinishLeave

  Function TosenFinishShow
    StrCpy $TosenStartupControl 0
    IfRebootFlag done 0
    ${NSD_CreateCheckbox} 120u 160u 195u 12u "$(TosenAuto)"
    Pop $TosenStartupControl
    SetCtlColors $TosenStartupControl "000000" "FFFFFF"
    ReadRegStr $TosenStartupValue HKCU "${TOSEN_RUN}" "${PRODUCTNAME}"
    ${If} $TosenStartupValue != ""
      ${NSD_Check} $TosenStartupControl
    ${EndIf}
    done:
  FunctionEnd

  Function TosenFinishLeave
    ${If} $TosenStartupControl != 0
      ${NSD_GetState} $TosenStartupControl $TosenStartupValue
      ${If} $TosenStartupValue == ${BST_CHECKED}
        WriteRegStr HKCU "${TOSEN_RUN}" "${PRODUCTNAME}" '$\"$INSTDIR\${MAINBINARYNAME}.exe$\"'
      ${Else}
        DeleteRegValue HKCU "${TOSEN_RUN}" "${PRODUCTNAME}"
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Preserve the startup preference when an update changes the install path.
  ReadRegStr $TosenStartupValue HKCU "${TOSEN_RUN}" "${PRODUCTNAME}"
  ${If} $TosenStartupValue != ""
    WriteRegStr HKCU "${TOSEN_RUN}" "${PRODUCTNAME}" '$\"$INSTDIR\${MAINBINARYNAME}.exe$\"'
  ${EndIf}
!macroend


