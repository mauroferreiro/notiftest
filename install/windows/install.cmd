@echo off
rem Installs the 'notiftest' command, shows its help and leaves a command window open to use it.
rem From a terminal with arguments it only installs: install.cmd [-BinDir D:\tools] [-SkipPath]
rem The PowerShell code is at the end of this file (after the marker line at the bottom); this part just runs it.
set "NT_SELF=%~f0"
set "NT_ARGS=%*"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:NT_SELF); $sb=[scriptblock]::Create($t.Substring($t.IndexOf('#'+'PS'+'#'))); try { iex ('& $sb ' + $env:NT_ARGS) } catch { Write-Host $_.Exception.Message; exit 1 }"
if errorlevel 1 (
  echo.
  echo Install failed. See the message above.
  pause
  exit /b 1
)
if not "%~1"=="" exit /b 0
rem The user PATH change only applies to new windows, so add the bin folder to this one too.
set "PATH=%USERPROFILE%\bin;%PATH%"
cd /d "%~dp0..\.."
echo.
call notiftest help
echo.
echo Ready. Type your notiftest commands below (for example: notiftest start). Close this window when done.
cmd /k
exit /b
#PS#
# Creates <BinDir>\notiftest.cmd, a one-line shim that runs sources\tools\notiftest.cmd from this kit,
# and adds <BinDir> to the user PATH. To remove it, run uninstall.cmd.
param(
  [string]$BinDir = (Join-Path $env:USERPROFILE 'bin'),
  [switch]$SkipPath
)

$ErrorActionPreference = 'Stop'
$Kit     = Join-Path (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $env:NT_SELF))) 'sources\tools'
$Target  = Join-Path $Kit 'notiftest.cmd'
$Shim    = Join-Path $BinDir 'notiftest.cmd'
$Marker  = 'REM managed-by: notiftest'
# Older versions of the kit used another name in the marker; treat those shims as ours too.
$MarkerPattern = 'REM managed-by: (notiftest|notification-taskbartab-test)'

function Get-NormalizedPath([string]$p) { $p.TrimEnd('\') }

function Test-PathEntry([string]$pathValue, [string]$dir) {
  $wanted = Get-NormalizedPath $dir
  return @($pathValue -split ';' | Where-Object { $_ -and ((Get-NormalizedPath ([Environment]::ExpandEnvironmentVariables($_))) -ieq $wanted) }).Count -gt 0
}

function Test-OurShim {
  return (Test-Path $Shim) -and ((Get-Content $Shim -Raw) -match $MarkerPattern)
}

if (-not (Test-Path $Target)) {
  throw "notiftest.cmd not found: $Target"
}
if ((Test-Path $Shim) -and -not (Test-OurShim)) {
  throw "$Shim already exists and was not created by this installer. Use -BinDir <other folder> or move that file."
}

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
$shimText = "@echo off`r`n$Marker`r`ncall `"$Target`" %*`r`n"
Set-Content -Path $Shim -Value $shimText -Encoding Default
Write-Host "Created $Shim -> $Target"

if ($SkipPath) {
  Write-Host "Skipped PATH change (-SkipPath). Add $BinDir to PATH yourself to use 'notiftest' everywhere."
} else {
  # Read the raw value (no %VAR% expansion) and write it back as REG_EXPAND_SZ, so existing entries such as
  # %USERPROFILE%\... keep their variables. [Environment]::SetEnvironmentVariable would expand them for good.
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  try {
    $userPath = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if (Test-PathEntry $userPath $BinDir) {
      Write-Host "PATH already contains $BinDir"
    } else {
      $newPath = if ($userPath) { $userPath.TrimEnd(';') + ';' + $BinDir } else { $BinDir }
      $key.SetValue('Path', $newPath, [Microsoft.Win32.RegistryValueKind]::ExpandString)
      Write-Host "Added $BinDir to the user PATH."
    }
  } finally { $key.Close() }
}

Write-Host ""
Write-Host "Done. Run:  notiftest start"
