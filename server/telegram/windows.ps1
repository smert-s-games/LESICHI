param([switch]$Setup, [switch]$Check)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$Config = Join-Path $env:LOCALAPPDATA 'LesichiTelegram'
$Python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if ($Setup) {
    if (!(Test-Path $Python)) {
        if (Get-Command py -ErrorAction SilentlyContinue) { py -3 -m venv .venv }
        else { python -m venv .venv }
        if ($LASTEXITCODE) { throw 'Install Python 3.12 x64 first' }
    }
    & $Python -m pip install -r requirements.txt
    if ($LASTEXITCODE) { throw 'Dependency installation failed' }
    New-Item -ItemType Directory -Force -Path $Config | Out-Null
    $Token = Read-Host 'Current Telegram bot token' -AsSecureString
    $Db = Read-Host 'Supabase direct or session URL (5432)' -AsSecureString
    $Cert = Read-Host 'Full CA certificate path (Enter for system roots)'
    if (!$Cert) { $Cert = 'system' }
    if ($Cert -ne 'system' -and !(Test-Path -LiteralPath $Cert -PathType Leaf)) { throw 'Certificate not found' }
    if (!$Token.Length -or !$Db.Length) { throw 'Empty credentials' }
    $Settings = @{token=($Token | ConvertFrom-SecureString); db=($Db | ConvertFrom-SecureString); cert=$Cert}
} else {
    $Settings = Import-Clixml (Join-Path $Config 'settings.xml')
}
function Read-LesichiValue([string]$Encrypted) {
    $Secure = ConvertTo-SecureString $Encrypted
    return [System.Net.NetworkCredential]::new('', $Secure).Password
}
$env:BOT_TOKEN = Read-LesichiValue $Settings.token
$env:DATABASE_URL = Read-LesichiValue $Settings.db
$env:PGSSLROOTCERT = $Settings.cert
$env:PYTHONUTF8 = '1'
if ($Setup -or $Check) {
    & $Python -B bot.py --check
    if ($LASTEXITCODE) { throw 'Check failed. Verify bot, database and CA.' }
    if ($Setup) { $Settings | Export-Clixml (Join-Path $Config 'settings.xml') }
    exit 0
}
& $Python -B bot.py
exit $LASTEXITCODE
