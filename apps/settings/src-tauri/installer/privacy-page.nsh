!ifndef MUELLE_PRIVACY_PAGE_INCLUDED
!define MUELLE_PRIVACY_PAGE_INCLUDED
!include nsDialogs.nsh

Var MuellePrivacyCheckbox

LangString MuellePrivacyTitle 1033 "Privacy"
LangString MuellePrivacyTitle 1034 "Privacidad"
LangString MuellePrivacyTitle 1036 "Confidentialité"
LangString MuellePrivacySubtitle 1033 "Optional connections and your preferences"
LangString MuellePrivacySubtitle 1034 "Conexiones opcionales y tus preferencias"
LangString MuellePrivacySubtitle 1036 "Connexions facultatives et préférences"
LangString MuellePrivacyBody 1033 "Muelle has no analytics, telemetry, automatic updates, AI usage or wallpaper downloads. It goes online only for weather and, if you add one, your own UniFi camera console, directly or through Ubiquiti's ui.com.$\r$\n$\r$\nWeather is enabled by default and needs a city or Windows location permission. Approximate coordinates go to Open-Meteo, or MET Norway as a backup; city lookup may use BigDataCloud. These services see your IP.$\r$\n$\r$\nPreferences and caches stay on your PC. Weather can be turned off in Settings. Updates preserve existing choices."
LangString MuellePrivacyBody 1034 "Muelle no tiene analítica, telemetría, actualizaciones automáticas, uso de IA ni descargas de fondos. Solo se conecta para el clima y, si añades una, tu propia consola de cámaras UniFi, directamente o a través de ui.com de Ubiquiti.$\r$\n$\r$\nEl clima está activo por defecto y necesita una ciudad o permiso de ubicación de Windows. Envía coordenadas aproximadas a Open-Meteo, o MET Norway como respaldo; buscar la ciudad puede usar BigDataCloud. Estos servicios reciben tu IP.$\r$\n$\r$\nAjustes y cachés quedan en tu PC. Puedes desactivar el clima en Ajustes. Las actualizaciones conservan tus preferencias."
LangString MuellePrivacyBody 1036 "Muelle n'a ni analyse, ni télémétrie, ni mises à jour automatiques, ni usage IA, ni téléchargement de fonds. Il ne va en ligne que pour la météo et, si vous en ajoutez une, votre propre console de caméras UniFi, directement ou via ui.com d'Ubiquiti.$\r$\n$\r$\nLa météo est activée par défaut et nécessite une ville ou l'autorisation de localisation Windows. Les coordonnées approximatives vont à Open-Meteo, ou MET Norway en secours ; la ville peut être recherchée via BigDataCloud. Ces services voient votre IP.$\r$\n$\r$\nRéglages et caches restent sur votre PC. La météo se désactive dans Paramètres. Les choix existants sont conservés."
LangString MuellePrivacyLink 1033 "Full privacy policy and service policies"
LangString MuellePrivacyLink 1034 "Política completa y políticas de los servicios"
LangString MuellePrivacyLink 1036 "Politique complète et politiques des services"
LangString MuellePrivacyOfflineLabel 1033 "Turn off weather on first launch"
LangString MuellePrivacyOfflineLabel 1034 "Desactivar el clima al iniciar"
LangString MuellePrivacyOfflineLabel 1036 "Désactiver la météo au démarrage"
LangString MuellePrivacyExisting 1033 "An existing configuration was found. Change these choices in Settings."
LangString MuellePrivacyExisting 1034 "Ya existe una configuración. Cambia estas opciones desde Ajustes."
LangString MuellePrivacyExisting 1036 "Une configuration existe déjà. Modifiez ces choix dans Paramètres."

Function MuellePrivacyPage
  IfSilent 0 +2
    Abort
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(MuellePrivacyTitle)" "$(MuellePrivacySubtitle)"
  nsDialogs::Create 1018
  Pop $R0
  ${If} $R0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 58% "$(MuellePrivacyBody)"
  Pop $R0
  ${NSD_CreateLink} 0 62% 100% 8% "$(MuellePrivacyLink)"
  Pop $R0
  ${NSD_OnClick} $R0 MuelleOpenPrivacyPolicy
  ${NSD_CreateCheckbox} 0 74% 100% 12% "$(MuellePrivacyOfflineLabel)"
  Pop $MuellePrivacyCheckbox
  ${If} ${FileExists} "$APPDATA\Muelle\config.json"
    EnableWindow $MuellePrivacyCheckbox 0
    ${NSD_CreateLabel} 0 87% 100% 12% "$(MuellePrivacyExisting)"
    Pop $R0
  ${ElseIf} $MuellePrivacyOffline = 1
    ${NSD_SetState} $MuellePrivacyCheckbox ${BST_CHECKED}
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function MuellePrivacyLeave
  ${NSD_GetState} $MuellePrivacyCheckbox $MuellePrivacyOffline
FunctionEnd

Function MuelleOpenPrivacyPolicy
  Pop $R0
  ExecShell "open" "https://muelle.crafter.run/privacy"
FunctionEnd
!endif
