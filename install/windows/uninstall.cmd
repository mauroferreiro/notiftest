@echo off
rem Removes the 'notiftest' command for this user. Double click, or from a terminal: uninstall.cmd [-BinDir D:\tools] [-SkipPath]
rem The PowerShell code is at the end of this file (after the marker line at the bottom); this part just runs it.
set "NT_SELF=%~f0"
set "NT_ARGS=%*"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:NT_SELF); $sb=[scriptblock]::Create($t.Substring($t.IndexOf('#'+'PS'+'#'))); try { iex ('& $sb ' + $env:NT_ARGS) } catch { Write-Host $_.Exception.Message; exit 1 }"
if errorlevel 1 (
  echo.
  echo Uninstall failed. See the message above.
  pause
  exit /b 1
)
if "%~1"=="" pause
exit /b 0
#PS#
# Deletes <BinDir>\notiftest.cmd (only if this kit created it). If <BinDir> is then empty,
# deletes the folder and removes it from the user PATH. If the folder has other files, it is left untouched.
param(
  [string]$BinDir = (Join-Path $env:USERPROFILE 'bin'),
  [switch]$SkipPath
)

$ErrorActionPreference = 'Stop'
$Shim    = Join-Path $BinDir 'notiftest.cmd'
$Marker  = 'REM managed-by: notiftest'
# Older versions of the kit used another name in the marker; treat those shims as ours too.
$MarkerPattern = 'REM managed-by: (notiftest|notification-taskbartab-test)'

function Get-NormalizedPath([string]$p) { $p.TrimEnd('\') }

function Test-PathEntry([string]$pathValue, [string]$dir) {
  $wanted = Get-NormalizedPath $dir
  return @($pathValue -split ';' | Where-Object { $_ -and ((Get-NormalizedPath ([Environment]::ExpandEnvironmentVariables($_))) -ieq $wanted) }).Count -gt 0
}

function Remove-PathEntry([string]$pathValue, [string]$dir) {
  $unwanted = Get-NormalizedPath $dir
  return (@($pathValue -split ';' | Where-Object { $_ -and ((Get-NormalizedPath ([Environment]::ExpandEnvironmentVariables($_))) -ine $unwanted) }) -join ';')
}

if (Test-Path $Shim) {
  if ((Get-Content $Shim -Raw) -match $MarkerPattern) {
    Remove-Item $Shim
    Write-Host "Removed $Shim"
  } else {
    Write-Host "Not removing ${Shim}: it was not created by this kit."
  }
} else {
  Write-Host "Nothing to remove: $Shim does not exist."
}

if (Test-Path $BinDir) {
  if (-not (Get-ChildItem $BinDir -Force)) {
    Remove-Item $BinDir
    Write-Host "Removed empty folder $BinDir."
    if (-not $SkipPath) {
      # Raw read and REG_EXPAND_SZ write: keeps %VAR% entries unexpanded (see install.cmd).
      $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
      try {
        $userPath = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if (Test-PathEntry $userPath $BinDir) {
          $key.SetValue('Path', (Remove-PathEntry $userPath $BinDir), [Microsoft.Win32.RegistryValueKind]::ExpandString)
          Write-Host "Removed $BinDir from the user PATH."
        }
      } finally { $key.Close() }
    }
  }
}

Write-Host "Uninstalled. Open a new terminal for PATH changes to apply."
