Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

foreach ($name in @('MANDELBULBER_EXECUTABLE', 'MANDELBULBER_SUPERVISOR', 'MANDELBULBER_SOURCE_TEMPLATE', 'MANDELBULBER_HARDENING_ROOT')) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
    throw "Required environment variable $name is missing."
  }
}
$executable = (Get-Item -LiteralPath $env:MANDELBULBER_EXECUTABLE).FullName
$supervisor = (Get-Item -LiteralPath $env:MANDELBULBER_SUPERVISOR).FullName
$source = (Get-Item -LiteralPath $env:MANDELBULBER_SOURCE_TEMPLATE).FullName
$evidenceRoot = [IO.Path]::GetFullPath($env:MANDELBULBER_HARDENING_ROOT)
New-Item -ItemType Directory -Force -Path $evidenceRoot | Out-Null
$runRoot = Join-Path $evidenceRoot ('real-crash-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $runRoot | Out-Null
$scene = Join-Path $runRoot 'slow.fract'
$output = Join-Path $runRoot 'crash.png'
$log = Join-Path $runRoot 'crash.log'
$state = Join-Path $runRoot 'state.json'
$parentScript = Join-Path $runRoot 'parent.cjs'
Copy-Item -LiteralPath $source -Destination $scene
$sceneText = [IO.File]::ReadAllText($scene).Replace('detail_level 2;', 'detail_level 0.01;')
[IO.File]::WriteAllText($scene, $sceneText, [Text.UTF8Encoding]::new($false))

$helperJson = ConvertTo-Json $supervisor -Compress
$executableJson = ConvertTo-Json $executable -Compress
$sceneJson = ConvertTo-Json $scene -Compress
$outputJson = ConvertTo-Json $output -Compress
$logJson = ConvertTo-Json $log -Compress
$stateJson = ConvertTo-Json $state -Compress
$childCode = "const {spawn}=require('node:child_process');const fs=require('node:fs');const child=spawn($helperJson,['--protocol','1','--parent-pid',String(process.pid),'--memory-bytes','4294967296','--active-process-limit','4','--',$executableJson,'--nogui','--no-cli-color','--format','png','--res','2048x2048','--output',$outputJson,'--logfilepath',$logJson,$sceneJson],{stdio:'ignore',windowsHide:true});fs.writeFileSync($stateJson,JSON.stringify({parentPid:process.pid,supervisorPid:child.pid}));setInterval(()=>{},1000);"
[IO.File]::WriteAllText($parentScript, $childCode, [Text.UTF8Encoding]::new($false))

$parent = $null
$supervisorPid = $null
$rendererPid = $null
try {
  $parent = Start-Process -FilePath (Get-Command node).Source -ArgumentList @($parentScript) -PassThru -WindowStyle Hidden
  $startDeadline = [DateTime]::UtcNow.AddSeconds(15)
  while (-not (Test-Path -LiteralPath $state) -and [DateTime]::UtcNow -lt $startDeadline) { Start-Sleep -Milliseconds 50 }
  if (-not (Test-Path -LiteralPath $state)) { throw 'The crash-test parent did not report its supervisor PID.' }
  $ids = Get-Content -LiteralPath $state -Raw | ConvertFrom-Json
  $supervisorPid = [int]$ids.supervisorPid
  while ($null -eq $rendererPid -and [DateTime]::UtcNow -lt $startDeadline) {
    $renderer = Get-CimInstance Win32_Process -Filter "ParentProcessId=$supervisorPid" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($renderer) { $rendererPid = [int]$renderer.ProcessId } else { Start-Sleep -Milliseconds 50 }
  }
  if ($null -eq $rendererPid) { throw 'A real Mandelbulber descendant did not start.' }
  Stop-Process -Id ([int]$ids.parentPid) -Force
  $goneDeadline = [DateTime]::UtcNow.AddSeconds(10)
  do {
    $supervisorAlive = Get-Process -Id $supervisorPid -ErrorAction SilentlyContinue
    $rendererAlive = Get-Process -Id $rendererPid -ErrorAction SilentlyContinue
    if (-not $supervisorAlive -and -not $rendererAlive) { break }
    Start-Sleep -Milliseconds 50
  } while ([DateTime]::UtcNow -lt $goneDeadline)
  $report = [ordered]@{
    schemaVersion = 1
    createdAt = [DateTimeOffset]::UtcNow.ToString('o')
    passed = -not $supervisorAlive -and -not $rendererAlive -and -not (Test-Path -LiteralPath $output)
    supervisorPid = $supervisorPid
    rendererPid = $rendererPid
    supervisorAlive = [bool]$supervisorAlive
    rendererAlive = [bool]$rendererAlive
    outputExists = Test-Path -LiteralPath $output
    outputBytes = if (Test-Path -LiteralPath $output) { (Get-Item -LiteralPath $output).Length } else { 0 }
  }
  $reportPath = Join-Path $runRoot 'real-crash-containment-report.json'
  [IO.File]::WriteAllText($reportPath, (($report | ConvertTo-Json) + "`n"), [Text.UTF8Encoding]::new($false))
  [ordered]@{ reportPath = $reportPath; result = $report } | ConvertTo-Json -Depth 3
  if (-not $report.passed) { exit 1 }
} finally {
  if ($null -ne $parent -and -not $parent.HasExited) { Stop-Process -Id $parent.Id -Force -ErrorAction SilentlyContinue }
  if ($null -ne $supervisorPid) { Stop-Process -Id $supervisorPid -Force -ErrorAction SilentlyContinue }
  if ($null -ne $rendererPid) { Stop-Process -Id $rendererPid -Force -ErrorAction SilentlyContinue }
}