<#
.SYNOPSIS
  Installs Fluent Text Editor as a portable user app, adds `fluent` / `FluentTextEditor`
  to your Windows User PATH, and registers the native Windows 11 top-level right-click menu
  ("Open with Fluent Text Editor") via an IExplorerCommand COM DLL + Sparse MSIX package.
#>

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$SourceExe = Join-Path $RepoRoot 'FluentTextEditor.exe'
if (-not (Test-Path $SourceExe)) {
    $SourceExe = Join-Path $RepoRoot 'src-tauri\target\release\fluent-text-editor.exe'
}
$SourceDll = Join-Path $RepoRoot 'shell-ext\target\release\fluent_shell_ext.dll'
$SourceMsix = Join-Path $RepoRoot 'shell-ext\FluentTextEditor.msix'

if (-not (Test-Path $SourceExe)) {
    throw "Could not find FluentTextEditor.exe. Build it first with: npx tauri build --no-bundle"
}
if (-not (Test-Path $SourceDll)) {
    throw "Could not find fluent_shell_ext.dll. Build it first with: cargo build --release --manifest-path shell-ext/Cargo.toml"
}
if (-not (Test-Path $SourceMsix)) {
    throw "Could not find FluentTextEditor.msix."
}

$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\FluentTextEditor'
$TargetExe = Join-Path $InstallDir 'FluentTextEditor.exe'
$TargetDll = Join-Path $InstallDir 'fluent_shell_ext.dll'
$TargetMsix = Join-Path $InstallDir 'FluentTextEditor.msix'
$CliShim = Join-Path $InstallDir 'fluent.cmd'

# 1. Copy standalone single-file exe, COM shell extension DLL, Sparse MSIX & `fluent` CLI shim
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Get-Process -Name 'FluentTextEditor' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 250

# Unregister old sparse package first so dllhost releases fluent_shell_ext.dll if loaded
$existingPkg = Get-AppxPackage -Name 'FluentTextEditor.ShellExt' -ErrorAction SilentlyContinue
if ($existingPkg) {
    $existingPkg | Remove-AppxPackage -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
}

Copy-Item -Force $SourceExe $TargetExe
Copy-Item -Force $SourceDll $TargetDll
Copy-Item -Force $SourceMsix $TargetMsix

@"
@echo off
start "" "%~dp0FluentTextEditor.exe" %*
"@ | Set-Content -Path $CliShim -Encoding ASCII

Write-Host "[1/4] Installed app & shell extension to $InstallDir" -ForegroundColor Green

# 2. Add install directory to User PATH (HKCU)
$currentUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($null -eq $currentUserPath) { $currentUserPath = '' }
$entries = $currentUserPath -split ';' | Where-Object { $_ -and $_.Trim() -ne '' }
$alreadyInPath = $entries | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') }

if (-not $alreadyInPath) {
    $newUserPath = ($entries + $InstallDir) -join ';'
    [Environment]::SetEnvironmentVariable('Path', $newUserPath, 'User')
    Write-Host "[2/4] Added $InstallDir to your User PATH (commands: fluent, FluentTextEditor)" -ForegroundColor Green
} else {
    Write-Host "[2/4] $InstallDir is already in your User PATH" -ForegroundColor Cyan
}

# 3. Register in Windows 11 "Open with -> Choose another app" list (HKCU)
$hkcu = [Microsoft.Win32.Registry]::CurrentUser
$appKey = $hkcu.CreateSubKey('Software\Classes\Applications\FluentTextEditor.exe')
$appKey.SetValue('FriendlyAppName', 'Fluent Text Editor')
$appKey.Close()
$appCmd = $hkcu.CreateSubKey('Software\Classes\Applications\FluentTextEditor.exe\shell\open\command')
$appCmd.SetValue('', "`"$TargetExe`" `"%1`"")
$appCmd.Close()

# 4. Sign Sparse MSIX with local self-signed cert & register Windows 11 Modern Context Menu
$signtool = Get-ChildItem -Path 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -like '*\x64\*' } |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $signtool) {
    throw "Windows SDK signtool.exe not found."
}

$cert = Get-ChildItem -Path 'Cert:\CurrentUser\My' |
    Where-Object { $_.Subject -eq 'CN=FluentTextEditorLocal' -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1

if (-not $cert) {
    $cert = New-SelfSignedCertificate `
        -Type Custom `
        -Subject 'CN=FluentTextEditorLocal' `
        -KeyUsage DigitalSignature `
        -FriendlyName 'Fluent Text Editor Local Shell Extension' `
        -CertStoreLocation 'Cert:\CurrentUser\My' `
        -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    Write-Host "[3/4] Created local code-signing certificate ($($cert.Thumbprint))" -ForegroundColor Green
} else {
    Write-Host "[3/4] Reusing local code-signing certificate ($($cert.Thumbprint))" -ForegroundColor Cyan
}

& $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $TargetMsix | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "signtool failed to sign $TargetMsix"
}

# Trust local certificate once in LocalMachine\Root & TrustedPeople (elevates only if not yet trusted)
$trustedRoot = Get-ChildItem -Path 'Cert:\LocalMachine\Root' -ErrorAction SilentlyContinue |
    Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
$trustedPeople = Get-ChildItem -Path 'Cert:\LocalMachine\TrustedPeople' -ErrorAction SilentlyContinue |
    Where-Object { $_.Thumbprint -eq $cert.Thumbprint }

if (-not $trustedRoot -or -not $trustedPeople) {
    $cerFile = Join-Path $InstallDir 'FluentTextEditorLocal.cer'
    Export-Certificate -Cert $cert -FilePath $cerFile -Force | Out-Null

    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )

    if ($isAdmin) {
        Import-Certificate -FilePath $cerFile -CertStoreLocation 'Cert:\LocalMachine\Root' | Out-Null
        Import-Certificate -FilePath $cerFile -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
    } else {
        Write-Host "      Requesting one-time UAC approval to trust the local certificate for Windows 11 context menu..." -ForegroundColor Yellow
        $cmd = "Import-Certificate -FilePath '$cerFile' -CertStoreLocation 'Cert:\LocalMachine\Root' | Out-Null; Import-Certificate -FilePath '$cerFile' -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null"
        $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"$cmd`""
        if ($p.ExitCode -ne 0) {
            throw "Certificate trust was canceled or failed (exit code $($p.ExitCode))."
        }
    }
}

# Register Sparse MSIX package as current user -> activates top-level Windows 11 right-click menu!
Add-AppxPackage -Path $TargetMsix -ExternalLocation $InstallDir

# Remove older classic HKCU shell keys so "Show more options" never displays duplicate entries
foreach ($legacyKey in @(
    'Software\Classes\*\shell\FluentTextEditor',
    'Software\Classes\Directory\shell\FluentTextEditor',
    'Software\Classes\Directory\Background\shell\FluentTextEditor'
)) {
    $hkcu.DeleteSubKeyTree($legacyKey, $false)
}

Write-Host "[4/4] Registered Windows 11 modern top-level context menu (Sparse MSIX + IExplorerCommand)!" -ForegroundColor Green
Write-Host ""
Write-Host "All set! Right-click any file, folder, or folder background in Windows 11 Explorer." -ForegroundColor White
Write-Host "If it doesn't appear immediately, restart Explorer once (Task Manager -> Windows Explorer -> Restart)." -ForegroundColor DarkGray
