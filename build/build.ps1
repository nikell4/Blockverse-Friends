param(
 [Parameter(Mandatory)][string]$RuntimeZip,
 [Parameter(Mandatory)][string]$Asar,
 [Parameter(Mandatory)][string]$RcEdit,
 [Parameter(Mandatory)][string]$MakeNsis,
 [Parameter(Mandatory)][string]$Destination,
 [string]$ExpectedHash="e7677a96d51a3c6f4eb6b3d9fc68600f50720e31b9d9ce2f5afab1bbe091348d",
 [switch]$SkipInstaller
)
$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
$target=[IO.Path]::GetFullPath($Destination)
$bundle=Join-Path $target 'files'
$stage=Join-Path $target 'application'
if((Get-FileHash -LiteralPath $RuntimeZip -Algorithm SHA256).Hash -ne $ExpectedHash){throw 'Electron SHA256 mismatch'}
if(Test-Path -LiteralPath $target){throw 'Build into a fresh directory'}
New-Item -ItemType Directory -Path $stage,$bundle | Out-Null
foreach($name in 'engine','ui','meta','licenses','main.cjs','preload.cjs','package.json'){
  Copy-Item -LiteralPath (Join-Path $project $name) -Destination $stage -Recurse
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($RuntimeZip)
try {
 foreach($entry in $archive.Entries){
  if(!$entry.Name -or $entry.FullName -eq 'resources/default_app.asar'){continue}
  if(($entry.FullName -like 'locales/*') -and $entry.Name -notin 'en-US.pak','ru.pak'){continue}
  $dest=[IO.Path]::GetFullPath((Join-Path $bundle $entry.FullName))
  if(!$dest.StartsWith($bundle+'\')){throw 'Unexpected entry'}
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))|Out-Null
  [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$dest)
 }
}finally{$archive.Dispose()}
New-Item -ItemType Directory -Force "$bundle\resources"|Out-Null
Copy-Item -LiteralPath "$project\licenses" -Destination "$bundle\licenses" -Recurse
node $Asar pack "$stage" "$bundle\resources\app.asar"
if($LASTEXITCODE -ne 0){throw 'ASAR failed'}
Rename-Item -LiteralPath "$bundle\electron.exe" -NewName 'Blockverse Friends.exe'
$editor=(Resolve-Path -LiteralPath $RcEdit).Path
Push-Location $bundle
try {
  & $editor 'Blockverse Friends.exe' --set-icon '..\application\ui\assets\icon.ico' --set-version-string ProductName 'Blockverse Friends' --set-version-string FileDescription 'Blockverse Friends' --set-version-string OriginalFilename 'Blockverse Friends.exe' --set-version-string CompanyName 'Blockverse Friends' --set-file-version '1.8.1.0' --set-product-version '1.8.1.0'
}finally{Pop-Location}
if($LASTEXITCODE -ne 0){throw 'Icon/version update failed'}
$list=Join-Path $target 'remove.nsh'
$lines=@()
foreach($item in (Get-ChildItem -LiteralPath $bundle -File -Recurse)){
  $lines+='Delete "$INSTDIR\'+$item.FullName.Substring($bundle.Length+1)+'"'
}
foreach($dir in (Get-ChildItem -LiteralPath $bundle -Directory -Recurse | Sort-Object { $_.FullName.Length } -Descending)){
  $lines+='RMDir "$INSTDIR\'+$dir.FullName.Substring($bundle.Length+1)+'"'
}
$lines | Set-Content -LiteralPath $list -Encoding ascii
if(!$SkipInstaller){
  $out=Join-Path $target "Blockverse-Friends-Setup.exe"
  & $MakeNsis "/V2" "/INPUTCHARSET" "UTF8" "/DPAYLOAD=$bundle" "/DOUTPUT=$out" "/DREMOVAL_LIST=$list" "$PSScriptRoot\setup.nsi"
  if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $out)){throw 'NSIS failed'}
  Get-FileHash $out -Algorithm SHA256
}
