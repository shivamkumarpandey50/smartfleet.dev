<#
  .\scripts\dev.ps1 -Build                  # build libs + all services, then start everything (light mode)
  .\scripts\dev.ps1                         # start everything (light mode, uses existing builds)
  .\scripts\dev.ps1 -Watch order-service    # light mode for all, watch mode only for order-service
  .\scripts\dev.ps1 -Stop                   # stop all services
#>
param(
  [string[]]$Watch = @(),
  [switch]$Build,
  [switch]$Stop
)

$root = Split-Path $PSScriptRoot -Parent
$services = [ordered]@{
  'user-service'         = 3001
  'restaurant-service'   = 3002
  'order-service'        = 3003
  'delivery-service'     = 3004
  'notification-service' = 3005
  'analytics-service'    = 3006
  'api-gateway'          = 3000
}

if ($Stop) {
  foreach ($port in $services.Values) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
      ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  }
  Get-Process powershell -ErrorAction SilentlyContinue |
    Where-Object { $services.Contains($_.MainWindowTitle) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
  Write-Host 'all services stopped'
  return
}

Set-Location $root
if ($Build) {
  pnpm --filter '@smartfleet/common' build
  pnpm --filter '@smartfleet/kafka' build
  foreach ($svc in $services.Keys) { pnpm --filter $svc build }
}

foreach ($svc in $services.Keys) {
  $script = if ($Watch -contains $svc) { 'start:dev' } else { 'start:prod' }
  $cmd = "`$host.UI.RawUI.WindowTitle = '$svc'; Set-Location '$root'; pnpm --filter $svc $script"
  Start-Process powershell -WindowStyle Minimized -ArgumentList '-NoExit', '-Command', $cmd
}
Write-Host "started $($services.Count) services (minimized windows). Health check:"
Write-Host "  foreach (`$p in 3000..3006) { try { (Invoke-RestMethod http://localhost:`$p/health).data.service } catch { `"`$p DOWN`" } }"