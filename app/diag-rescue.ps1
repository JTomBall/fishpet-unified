# FishPet Crash-Proof Diagnostic Log Uploader & Rescue Tool (Zero Electron/Node Dependency)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$RelayBase = if ($env:FISHPET_RELAY_URL) { $env:FISHPET_RELAY_URL.TrimEnd('/') } else { 'https://ajaymac-mini.tail0429d3.ts.net:8443' }
$Code = if ($env:DIAG_CODE) { $env:DIAG_CODE.Trim().ToUpper() } else { '' }
$Interactive = [string]::IsNullOrWhiteSpace($Code)

function Scrub-LogText([string]$raw) {
  if (-not $raw) { return '' }
  $s = $raw
  $s = [regex]::Replace($s, 'sk-[A-Za-z0-9_\-]{12,}', '[REDACTED_API_KEY]')
  $s = [regex]::Replace($s, 'ghp_[A-Za-z0-9]{16,}', '[REDACTED_GH_TOKEN]')
  $s = [regex]::Replace($s, '\b\d{8,12}:[A-Za-z0-9_\-]{28,}\b', '[REDACTED_TG_TOKEN]')
  $s = [regex]::Replace($s, '(?i)(Bearer\s+)[A-Za-z0-9\-._~+/=]{12,}', '$1[REDACTED_TOKEN]')
  $s = [regex]::Replace($s, '(?i)(password|passwd|apikey|api_key|token|secret|authcode)\s*[:=]\s*\S+', '$1=[REDACTED]')
  $s = [regex]::Replace($s, '(?i)C:\\Users\\[^\\/\r\n"]+', 'C:\Users\<USER>')
  $s = [regex]::Replace($s, '[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}', '[REDACTED_EMAIL]')
  $s = [regex]::Replace($s, '(?<!\d)1[3-9]\d{9}(?!\d)', '[REDACTED_PHONE]')
  $s = [regex]::Replace($s, '(?<!\d)0[789]0-?\d{4}-?\d{4}(?!\d)', '[REDACTED_JP_PHONE]')
  return $s
}

function Find-FishPetDataDir {
  if ($env:FISHPET_DIAG_DATA_DIR -and (Test-Path $env:FISHPET_DIAG_DATA_DIR)) {
    return $env:FISHPET_DIAG_DATA_DIR
  }
  $appData = [Environment]::GetFolderPath('ApplicationData')
  $names = @('FishPet-Unified', 'FishPet-GLM', 'fishpet', 'FishPet')
  $best = $null
  $bestTime = [DateTime]::MinValue
  foreach ($n in $names) {
    $d = Join-Path $appData $n
    $log = Join-Path $d 'pet-boot.log'
    if (Test-Path $log) {
      $t = (Get-Item $log).LastWriteTimeUtc
      if ($t -gt $bestTime) {
        $bestTime = $t
        $best = $d
      }
    }
  }
  return $best
}

function Kill-StaleElectron {
  $procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match 'electron\.exe' -and $_.ExecutablePath -match 'FishPet'
  })
  if ($procs.Count -eq 0) {
    Write-Host '未发现残留的大肥鱼 electron.exe 进程。' -ForegroundColor Green
    return
  }
  foreach ($p in $procs) {
    try {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
      Write-Host ("已清理残留进程 PID=" + $p.ProcessId) -ForegroundColor Yellow
    } catch {}
  }
}

function Test-FishPetDiagSignature([string]$filePath) {
  try {
    $fi = Get-Item -LiteralPath $filePath -ErrorAction Stop
    if (-not $fi -or $fi.Length -le 0 -or $fi.Length -gt 26214400) { return $false }
    $fs = [System.IO.File]::OpenRead($filePath)
    try {
      $len = [Math]::Min(4096, [int]$fi.Length)
      $buf = New-Object byte[] $len
      $read = $fs.Read($buf, 0, $len)
      $head = [System.Text.Encoding]::UTF8.GetString($buf, 0, $read)
      return ($head -match '(?i)(===\s*FISHPET DIAGNOSTIC SNAPSHOT\s*===|FishPet Crash-Proof Diagnostic Log Uploader|PAGE\[[01]\]\s+\[pet\]|\b(?:pet-boot|pet-prefs|diag-log-|diag-bind|fishpet-sensor|lhm-fanctl|LibreHardwareMonitor|apply-patch|agy_bridge|glm_agent|unified_context_db|FishPet-Unified|FishPet-GLM)\b|\[boot\]\s)')
    } finally {
      $fs.Dispose()
    }
  } catch {
    return $false
  }
}

function Cleanup-StaleDiagTempFiles([string]$dataDir) {
  $cleaned = 0
  $strictRe = '(?i)^(?:FishPet-Diag-\d{8,14}(?:[-_][A-Za-z0-9_-]+)?(?:\s*\(\d+\))?\.(?:log|txt|zip|tmp)|fishpet-diag-[A-Za-z0-9._ -]+\.(?:log|txt|zip|tmp)|diag-(?:upload|export|bundle|rescue)-[A-Za-z0-9._ -]+\.(?:log|txt|tmp))$'
  $legacyCopyRe = '(?i)^(?:pet-boot(?:\s*\(\d+\))?\.log(?:\.old|\s*\(\d+\)\.old)?|last-auto-restart(?:\s*\(\d+\))?\.log|diag-rescue(?:\s*\(\d+\))?\.(?:ps1|log|txt)|fishpet-rescue(?:\s*\(\d+\))?\.(?:ps1|log|txt)|(?:fishpet-debug|fishpet-crash|lhm-probe|lhm-write-test)(?:[-_][A-Za-z0-9._-]+)?\.(?:log|txt|tmp))$'
  $protectedExtRe = '(?i)\.(?:json|db|sqlite|sqlite3|ldb|sst|wal|shm|jsonl|md|csv|tsv|xlsx|xls|pdf|png|jpe?g|gif|webp|mp3|wav|mp4|exe|msi|lnk|url)$'

  $targets = @()
  try { $targets += @{ dir = [Environment]::GetFolderPath('Desktop'); scope = 'desktop_or_temp' } } catch {}
  try {
    $homeDir = [Environment]::GetFolderPath('UserProfile')
    if ($homeDir) {
      $targets += @{ dir = (Join-Path $homeDir 'Desktop'); scope = 'desktop_or_temp' }
      $targets += @{ dir = (Join-Path $homeDir 'OneDrive\Desktop'); scope = 'desktop_or_temp' }
      $targets += @{ dir = (Join-Path $homeDir 'Downloads'); scope = 'strict_only' }
    }
  } catch {}
  if ($dataDir) { $targets += @{ dir = $dataDir; scope = 'strict_only' } }
  try {
    $appData = [Environment]::GetFolderPath('ApplicationData')
    if ($appData) {
      foreach ($p in @('FishPet-Unified', 'FishPet-GLM', 'FishPet')) {
        $targets += @{ dir = (Join-Path $appData $p); scope = 'strict_only' }
      }
    }
  } catch {}
  try {
    $tmpRoot = [System.IO.Path]::GetTempPath()
    $targets += @{ dir = (Join-Path $tmpRoot 'fishpet-diag-export'); scope = 'desktop_or_temp' }
    $targets += @{ dir = $tmpRoot; scope = 'desktop_or_temp' }
  } catch {}

  $seen = @{}
  foreach ($t in $targets) {
    $d = $t.dir
    if (-not $d -or -not (Test-Path -LiteralPath $d)) { continue }
    $key = ([System.IO.Path]::GetFullPath($d)).ToLowerInvariant()
    if ($seen.ContainsKey($key)) { continue }
    $seen[$key] = $true
    try {
      Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.Name -match $protectedExtRe) { return }
        $isMatch = ($_.Name -match $strictRe)
        if (-not $isMatch -and $t.scope -eq 'desktop_or_temp' -and ($_.Name -match $legacyCopyRe)) {
          $isMatch = Test-FishPetDiagSignature $_.FullName
        }
        if (-not $isMatch) { return }
        try {
          Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
          if (-not (Test-Path -LiteralPath $_.FullName)) { $cleaned++ }
        } catch {}
      }
    } catch {}
  }
  return $cleaned
}

function Invoke-DiagUpload([string]$diagCode, [string]$srcTag) {
  $dataDir = Find-FishPetDataDir
  if (-not $dataDir) {
    Write-Host '未在本机 %APPDATA% 下找到大肥鱼运行日志（pet-boot.log）。' -ForegroundColor Red
    return $false
  }
  $profileName = Split-Path $dataDir -Leaf
  $logPath = Join-Path $dataDir 'pet-boot.log'
  $oldPath = Join-Path $dataDir 'pet-boot.log.old'

  $bootTail = ''
  if (Test-Path $logPath) {
    $lines = Get-Content -LiteralPath $logPath -Encoding UTF8 -ErrorAction SilentlyContinue
    if ($lines.Count -gt 450) { $lines = $lines[($lines.Count - 450)..($lines.Count - 1)] }
    $bootTail = ($lines -join [Environment]::NewLine)
  }
  $oldTail = ''
  if (Test-Path $oldPath) {
    $ol = Get-Content -LiteralPath $oldPath -Encoding UTF8 -ErrorAction SilentlyContinue
    if ($ol.Count -gt 120) { $ol = $ol[($ol.Count - 120)..($ol.Count - 1)] }
    $oldTail = ($ol -join [Environment]::NewLine)
  }

  $clientVer = 'unknown'
  $prefPath = Join-Path $dataDir 'pet-prefs.json'
  if (Test-Path $prefPath) {
    try {
      $pf = Get-Content -LiteralPath $prefPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($pf.lastSeenVersion) { $clientVer = [string]$pf.lastSeenVersion }
    } catch {}
  }

  $osCaption = ''
  $memGb = 0
  try {
    $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
    if ($os) {
      $osCaption = [string]$os.Caption
      $memGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    }
  } catch {}

  $nowStr = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz')
  $combined = @(
    "=== FISHPET DIAGNOSTIC SNAPSHOT ==="
    ("Profile: " + $profileName + " | ClientVersion: " + $clientVer + " | Source: " + $srcTag)
    ("OS: " + $osCaption + " | RAM: " + $memGb + "GB | Time: " + $nowStr)
    ""
    "--- pet-boot.log (tail) ---"
    $bootTail
    ""
    "--- pet-boot.log.old (tail) ---"
    $oldTail
  ) -join [Environment]::NewLine

  $scrubbed = Scrub-LogText $combined
  if ($scrubbed.Length -gt 380000) {
    $scrubbed = $scrubbed.Substring($scrubbed.Length - 380000)
  }

  $boundDeviceId = ''
  $boundMember = ''
  $bindPath = Join-Path $dataDir 'diag-binding.json'
  if (Test-Path $bindPath) {
    try {
      $bf = Get-Content -LiteralPath $bindPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($bf.deviceId) { $boundDeviceId = [string]$bf.deviceId }
      if ($bf.memberCode) { $boundMember = [string]$bf.memberCode }
    } catch {}
  }

  $payloadObj = @{
    diagCode = $diagCode
    deviceId = $boundDeviceId
    source = $srcTag
    profile = $profileName
    clientVersion = $clientVer
    os = $osCaption
    ramGb = $memGb
    logText = $scrubbed
  }
  $json = $payloadObj | ConvertTo-Json -Depth 4 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)

  Write-Host ("正在上传脱敏诊断日志 (" + [math]::Round($bytes.Length / 1024.0, 1) + " KB) 到大肥鱼中继...") -ForegroundColor Cyan
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
  try {
    $resp = Invoke-RestMethod -Uri ($RelayBase + '/relay/diag-upload') -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 25
    if ($resp -and $resp.ok) {
      $cleaned = Cleanup-StaleDiagTempFiles -dataDir $dataDir
      $lid = if ($resp.logId) { " | 日志编号: " + $resp.logId } else { "" }
      $cleanHint = if ($cleaned -gt 0) { " | 已自动清理 " + $cleaned + " 个残余临时日志文件" } else { "" }
      Write-Host ("上传成功！成员: " + $resp.memberCode + $lid + $cleanHint + " | 已私密送达作者排查（绝不进群聊）。") -ForegroundColor Green
      return $true
    } else {
      Write-Host ("上传失败: " + ($resp.error)) -ForegroundColor Red
      return $false
    }
  } catch {
    $errMsg = $_.Exception.Message
    try {
      $sr = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
      $errBody = $sr.ReadToEnd()
      if ($errBody) { $errMsg = $errBody }
    } catch {}
    Write-Host ("上传失败: " + $errMsg) -ForegroundColor Red
    return $false
  }
}

if (-not $Interactive) {
  Write-Host ("=== 大肥鱼一键脱敏日志直传 (识别码: " + $Code + ") ===") -ForegroundColor Cyan
  $ok = Invoke-DiagUpload -diagCode $Code -srcTag 'oneliner-rescue'
  if (-not $ok) { exit 1 }
  exit 0
}

Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "   大肥鱼桌宠 · 离线故障救援与诊断日志工具" -ForegroundColor Cyan
Write-Host "   (不依赖桌宠界面 · 自动脱敏 · 绝不传聊天和密钥)" -ForegroundColor Gray
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "1) 输入 6 位诊断码 或 你的专属识别码(如 MEM-002) -> 上传脱敏运行日志"
Write-Host "2) 清理卡死/残留的 electron.exe 进程"
Write-Host "3) 退出"
$choice = Read-Host "请选择 [1/2/3] (默认 1)"
if ([string]::IsNullOrWhiteSpace($choice)) { $choice = '1' }

if ($choice -eq '2') {
  Kill-StaleElectron
  Read-Host "按回车退出"
  exit 0
}
if ($choice -eq '1') {
  $dDir = Find-FishPetDataDir
  $boundHint = ''
  if ($dDir) {
    $bp = Join-Path $dDir 'diag-binding.json'
    if (Test-Path $bp) {
      try {
        $bo = Get-Content -LiteralPath $bp -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($bo.memberCode -and $bo.deviceId) { $boundHint = ($bo.memberCode + ' / ' + $bo.deviceId) }
      } catch {}
    }
  }
  if ($boundHint) {
    Write-Host ("检测到本机已绑定双码：" + $boundHint + "（直接按回车即可免输码上传！）") -ForegroundColor Green
  }
  $inCode = (Read-Host "请输入 6 位诊断码 或 专属识别码(如 MEM-011；已绑定可直接回车)").Trim().ToUpper()
  if (-not $inCode -and -not $boundHint) {
    Write-Host "未输入识别码，已取消。" -ForegroundColor Yellow
    exit 1
  }
  Invoke-DiagUpload -diagCode $inCode -srcTag 'offline-rescue-bat' | Out-Null
  Read-Host "按回车退出"
}
