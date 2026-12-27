; Opening the installer is all there is to it: it installs, and HexSketch opens.
;
; Tauri's installer has pages to click through, and a "passive" mode for
; scripts (/P) that shows only how far it has got. This turns that on for
; everybody. Whoever wants another folder can still say so: /D=C:\Folder.

ShowInstDetails nevershow
!define MUI_CUSTOMFUNCTION_GUIINIT OneClick

; 1 when it was opened by somebody, and not run by a script with /P
Var ByHand
; 1 when there was a HexSketch here before
Var Again

; The one hook that stands outside a section, where a function can be, and
; after $PassiveMode is known. Runs before the first page would show.
!macro NSIS_HOOK_PREFINISHPAGE
  Function OneClick
    ${If} $PassiveMode <> 1
      StrCpy $ByHand 1
      StrCpy $PassiveMode 1
      ; With no page to ask on, the version there before would be uninstalled first, and
      ; HexSketch closed for it with a drawing in it. An update goes over the top instead.
      StrCpy $UpdateMode 1
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $Again 1
  ${EndIf}
  ; An open HexSketch is asked about before it is closed, as there may be a drawing in it.
  ; And from here on it is a first installation like any other, with a place in the Start menu.
  ${If} $ByHand = 1
    StrCpy $PassiveMode 0
    StrCpy $UpdateMode 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $ByHand = 1
    StrCpy $PassiveMode 1
    ; Not put back for somebody who has thrown it away.
    ${If} $Again <> 1
      Call CreateOrUpdateDesktopShortcut
    ${EndIf}
    Call RunMainBinary
  ${EndIf}
!macroend
