<#
.SYNOPSIS
  Cleanly removes Fluent Text Editor's Windows 11 modern context menu (Sparse MSIX),
  legacy registry entries, User PATH entry, and %LOCALAPPDATA%\Programs\FluentTextEditor.
#>

$ErrorActionPreference = 'Continue'

$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\FluentTextEditor'
$hkcu = [Microsoft.Win32.Registry]::CurrentUser

# 1. Remove Windows 11 Sparse MSIX shell extension package
$pkg = Get-AppxPackage -Name 'FluentTextEditor.ShellExt' -ErrorAction SilentlyContinue
if ($pkg) {
    $pkg | Remove-AppxPackage
    Write-Host "[1/4] Unregistered Windows 11 modern context menu package" -ForegroundColor Green
} else {
    Write-Host "[1/4] No Sparse MSIX package was registered" -ForegroundColor Cyan
}

# 2. Remove Registry context menu & Open With entries safely
foreach ($k in @(
    'Software\Classes\*\shell\FluentTextEditor',
    'Software\Classes\Directory\shell\FluentTextEditor',
    'Software\Classes\Directory\Background\shell\FluentTextEditor',
    'Software\Classes\Applications\FluentTextEditor.exe'
)) {
    $hkcu.DeleteSubKeyTree($k, $false)
}
Write-Host "[2/4] Removed Registry Open With & legacy menu entries" -ForegroundColor Green

# 3. Remove from User PATH
$currentUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($currentUserPath) {
    $filtered = ($currentUserPath -split ';') | Where-Object {
        $_ -and ($_.TrimEnd('\') -ine $InstallDir.TrimEnd('\'))
    }
    [Environment]::SetEnvironmentVariable('Path', ($filtered -join ';'), 'User')
    Write-Host "[3/4] Removed $InstallDir from your User PATH" -ForegroundColor Green
}

# 4. Remove installed files
Get-Process -Name 'FluentTextEditor' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300
if (Test-Path $InstallDir) {
    Remove-Item -Path $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "[4/4] Removed $InstallDir" -ForegroundColor Green
}

Write-Host "Uninstall complete." -ForegroundColor White
