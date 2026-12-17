!ifndef MUELLE_COMPANIONS_PAGE_INCLUDED
!define MUELLE_COMPANIONS_PAGE_INCLUDED
!include nsDialogs.nsh

; The desktop companions are optional: this page shows them and asks. When
; left out, the installer skips the companions program (muelle-mate.exe) and
; the characters that come with it (companions\*), and removes them if an
; earlier version installed them. Characters the user added live in
; %APPDATA%\Muelle\companions and are never touched. The choice is
; remembered for the next install and update.

; 1 install them, 0 leave them out, "" not decided yet (silent and update
; installs skip the page: MuelleCompanionsDefault fills it in).
Var MuelleCompanions
Var MuelleCompanionsCheckbox
Var MuelleCompanionsImage
; 1 when the installer may ask: Muelle installs in one go (passive), and
; this page is the one question a double-clicked installer asks. Set in
; .onInit: 0 with /P (passive on purpose), and silent (/S) and update
; (/UPDATE) installs never ask either.
Var MuelleCompanionsAsk

LangString MuelleCompanionsTitle 1033 "Desktop companions"
LangString MuelleCompanionsTitle 1034 "Acompañantes de escritorio"
LangString MuelleCompanionsTitle 1036 "Compagnons de bureau"
LangString MuelleCompanionsSubtitle 1033 "Optional characters who keep you company"
LangString MuelleCompanionsSubtitle 1034 "Personajes opcionales que te hacen compañía"
LangString MuelleCompanionsSubtitle 1036 "Des personnages facultatifs pour vous tenir compagnie"
LangString MuelleCompanionsBody 1033 "Three anime characters and Kuro, a black cat, who live on your desktop. They sit on your windows, wave, make little hearts and keep you company. Turn them on in Settings > Companions. They take about 40 MB of disk space. Leave this unchecked to skip them; run the installer again any time to add them."
LangString MuelleCompanionsBody 1034 "Tres personajes de anime y Kuro, una gata negra, que viven en tu escritorio. Se sientan en tus ventanas, saludan, hacen corazones y te hacen compañía. Actívalos en Ajustes > Acompañantes. Ocupan unos 40 MB. Desmarca la casilla para no instalarlos; puedes añadirlos cuando quieras volviendo a ejecutar el instalador."
LangString MuelleCompanionsBody 1036 "Trois personnages d'anime et Kuro, une chatte noire, qui vivent sur votre bureau. Ils s'assoient sur vos fenêtres, saluent, font des petits cœurs et vous tiennent compagnie. Activez-les dans Paramètres > Compagnons. Ils occupent environ 40 Mo. Décochez pour ne pas les installer ; relancez l'installateur à tout moment pour les ajouter."
LangString MuelleCompanionsLabel 1033 "Install the desktop companions"
LangString MuelleCompanionsLabel 1034 "Instalar los acompañantes de escritorio"
LangString MuelleCompanionsLabel 1036 "Installer les compagnons de bureau"

; The earlier choice, or "install them" when there is none (a first install,
; or an update from 0.1.57-0.1.58, which always installed them).
Function MuelleCompanionsDefault
  ${If} $MuelleCompanions == ""
    ClearErrors
    ReadRegDWORD $MuelleCompanions SHCTX "${MANUPRODUCTKEY}" "Companions"
    ${If} ${Errors}
    ${OrIf} $MuelleCompanions != 0
      StrCpy $MuelleCompanions 1
    ${EndIf}
  ${EndIf}
FunctionEnd

Function MuelleCompanionsPage
  IfSilent 0 +2
    Abort
  ${If} $MuelleCompanionsAsk <> 1
  ${OrIf} $UpdateMode = 1
    Abort
  ${EndIf}
  Call MuelleCompanionsDefault
  !insertmacro MUI_HEADER_TEXT "$(MuelleCompanionsTitle)" "$(MuelleCompanionsSubtitle)"
  nsDialogs::Create 1018
  Pop $R0
  ${If} $R0 == error
    Abort
  ${EndIf}

  ; The only page shown (the rest is passive): it starts the install, and
  ; there is nothing to go back to.
  GetDlgItem $R0 $HWNDPARENT 1
  SendMessage $R0 ${WM_SETTEXT} 0 "STR:$(^InstallBtn)"
  GetDlgItem $R0 $HWNDPARENT 3
  EnableWindow $R0 0

  ; The picture: one of five, for 100-200% display scale. Windows stretches
  ; bitmaps without smoothing, so it is shown at its own size, centred, or
  ; squeezed only when at most 3% wider than the space.
  nsDialogs::CreateControl STATIC ${WS_CHILD}|${WS_VISIBLE}|${SS_BITMAP}|${SS_CENTERIMAGE} 0 0 0 100% 52% ""
  Pop $R1
  ; Its width in pixels (a RECT: left, top, right, bottom).
  System::Call "*(i,i,i,i)p.R2"
  System::Call "user32::GetClientRect(p $R1, p $R2)"
  System::Call "*$R2(i,i,i.R3,i)"
  System::Free $R2
  ; The space plus 3%, to compare with each picture's width.
  IntOp $R4 $R3 * 103
  IntOp $R4 $R4 / 100
  InitPluginsDir
  ${If} $R4 >= 912
    File "/oname=$PLUGINSDIR\muelle-companions.bmp" "${MUELLE_INSTALLER_DIRECTORY}\companions-200.bmp"
    StrCpy $R5 912
  ${ElseIf} $R4 >= 798
    File "/oname=$PLUGINSDIR\muelle-companions.bmp" "${MUELLE_INSTALLER_DIRECTORY}\companions-175.bmp"
    StrCpy $R5 798
  ${ElseIf} $R4 >= 684
    File "/oname=$PLUGINSDIR\muelle-companions.bmp" "${MUELLE_INSTALLER_DIRECTORY}\companions-150.bmp"
    StrCpy $R5 684
  ${ElseIf} $R4 >= 570
    File "/oname=$PLUGINSDIR\muelle-companions.bmp" "${MUELLE_INSTALLER_DIRECTORY}\companions-125.bmp"
    StrCpy $R5 570
  ${Else}
    File "/oname=$PLUGINSDIR\muelle-companions.bmp" "${MUELLE_INSTALLER_DIRECTORY}\companions-100.bmp"
    StrCpy $R5 456
  ${EndIf}
  ${If} $R5 > $R3
    ${NSD_SetStretchedImage} $R1 "$PLUGINSDIR\muelle-companions.bmp" $MuelleCompanionsImage
  ${Else}
    ${NSD_SetImage} $R1 "$PLUGINSDIR\muelle-companions.bmp" $MuelleCompanionsImage
  ${EndIf}

  ${NSD_CreateLabel} 0 55% 100% 31% "$(MuelleCompanionsBody)"
  Pop $R0
  ${NSD_CreateCheckbox} 0 88% 100% 12% "$(MuelleCompanionsLabel)"
  Pop $MuelleCompanionsCheckbox
  ${If} $MuelleCompanions = 1
    ${NSD_SetState} $MuelleCompanionsCheckbox ${BST_CHECKED}
  ${EndIf}
  nsDialogs::Show
  ${NSD_FreeImage} $MuelleCompanionsImage
FunctionEnd

Function MuelleCompanionsLeave
  ${NSD_GetState} $MuelleCompanionsCheckbox $R0
  ${If} $R0 = ${BST_CHECKED}
    StrCpy $MuelleCompanions 1
  ${Else}
    StrCpy $MuelleCompanions 0
  ${EndIf}
FunctionEnd

; One of the app's resources (from tauri.bundle.conf.json): the companions'
; ones (companions\...) only when they are wanted, and removed otherwise.
!macro MUELLE_RESOURCE DEST SRC
  StrCpy $R9 "${DEST}" 11
  ${If} $R9 == "companions\"
    ${If} $MuelleCompanions = 1
      File /a "/oname=${DEST}" "${SRC}"
    ${Else}
      Delete "$INSTDIR\${DEST}"
    ${EndIf}
  ${Else}
    File /a "/oname=${DEST}" "${SRC}"
  ${EndIf}
!macroend

; One of the app's programs (externalBin): the companions program only when
; they are wanted, and removed otherwise.
!macro MUELLE_BINARY DEST SRC
  !if "${DEST}" == "muelle-mate.exe"
    ${If} $MuelleCompanions = 1
      File /a "/oname=${DEST}" "${SRC}"
    ${Else}
      Delete "$INSTDIR\${DEST}"
    ${EndIf}
  !else
    File /a "/oname=${DEST}" "${SRC}"
  !endif
!macroend
!endif
