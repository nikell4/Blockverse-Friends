Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
!include "MUI2.nsh"
!include "x64.nsh"
!define APP "Blockverse Friends"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\BlockverseFriends"
Name "${APP}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Blockverse Friends"
Icon "..\ui\assets\icon.ico"
UninstallIcon "..\ui\assets\icon.ico"
BrandingText "Blockverse Friends   •   1.8.1"
VIProductVersion "1.8.1.0"
VIAddVersionKey /LANG=1049 "ProductName" "Blockverse Friends"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка Blockverse Friends"
VIAddVersionKey /LANG=1049 "FileVersion" "1.8.1"
VIAddVersionKey /LANG=1049 "LegalCopyright" "Blockverse Friends"
!define MUI_ABORTWARNING
!define MUI_ICON "..\ui\assets\icon.ico"
!define MUI_UNICON "..\ui\assets\icon.ico"
!define MUI_WELCOMEPAGE_TITLE "Установка Blockverse Friends"
!define MUI_WELCOMEPAGE_TEXT "Minecraft Java Edition с каталогом Modrinth, локальным профилем и серверами для друзей.$\r$\n$\r$\nЛаунчер установится для текущего пользователя. Для загрузки игры, Java и выбранных дополнений нужен интернет.$\r$\n$\r$\nЕсли лаунчер уже открыт, закройте его перед установкой."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Blockverse Friends.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить Blockverse Friends"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Требуется 64-разрядная Windows."
    Abort
  ${EndIf}
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Blockverse Friends"
FunctionEnd
Section "Blockverse Friends"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${PAYLOAD}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Blockverse Friends.lnk" "$INSTDIR\Blockverse Friends.exe"
  CreateShortcut "$DESKTOP\Blockverse Friends.lnk" "$INSTDIR\Blockverse Friends.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "1.8.1"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Blockverse Friends.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Blockverse Friends.lnk"
  Delete "$DESKTOP\Blockverse Friends.lnk"
  !include "${REMOVAL_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd

