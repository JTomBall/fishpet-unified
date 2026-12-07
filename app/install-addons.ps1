param(
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [Parameter(Mandatory = $false)][string]$Addons = ""
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ids = @($Addons.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($ids.Count -eq 0) {
    Write-Output "No cloud addons selected."
    exit 0
}

$apiUrl = "https://api.github.com/repos/JTomBall/fishpet-unified/releases/latest"
$latestDlBase = "https://github.com/JTomBall/fishpet-unified/releases/latest/download"
$apiMirrors = @("https://edgeone.gh-proxy.com/", "https://gh-proxy.org/", "https://gh-proxy.com/", "")
$dlMirrors = @("https://edgeone.gh-proxy.com/", "https://gh-proxy.org/", "https://gh-proxy.com/", "https://ghfast.top/", "")

$release = $null
foreach ($m in $apiMirrors) {
    try {
        $u = $m + $apiUrl
        Write-Output "Fetching cloud module catalog from $u ..."
        $release = Invoke-RestMethod -Uri $u -Headers @{ "User-Agent" = "FishPet-Unified-Installer" } -TimeoutSec 10
        if ($release -and $release.assets) { break }
    } catch {
        Write-Output "Catalog fetch failed ($m): $($_.Exception.Message)"
    }
}

if (-not $release -or -not $release.assets) {
    Write-Output "GitHub API unavailable or rate-limited; switching to Zero-API latest/download fallback..."
}

foreach ($id in $ids) {
    $assetName = "addon-$id.zip"
    $dlBaseUrl = "$latestDlBase/$assetName"
    $shaBaseUrl = "$latestDlBase/$assetName.sha256"
    $expectedSha = ""

    if ($release -and $release.assets) {
        $asset = $release.assets | Where-Object { $_.name -ieq $assetName } | Select-Object -First 1
        if ($asset -and $asset.browser_download_url) {
            $dlBaseUrl = $asset.browser_download_url
            if ($asset.digest -and $asset.digest -match "sha256:([a-fA-F0-9]{64})") {
                $expectedSha = $Matches[1].ToLower()
            }
            $shaAsset = $release.assets | Where-Object { $_.name -ieq "$assetName.sha256" } | Select-Object -First 1
            if ($shaAsset -and $shaAsset.browser_download_url) {
                $shaBaseUrl = $shaAsset.browser_download_url
            }
        }
    }

    if (-not $expectedSha) {
        foreach ($m in $dlMirrors) {
            try {
                $txt = (Invoke-WebRequest -Uri ($m + $shaBaseUrl) -UseBasicParsing -TimeoutSec 10).Content
                if ($txt -match "\b([a-fA-F0-9]{64})\b") { $expectedSha = $Matches[1].ToLower(); break }
            } catch {}
        }
    }

    $tmpZip = Join-Path $env:TEMP "fishpet-$assetName"
    $ok = $false
    foreach ($m in $dlMirrors) {
        try {
            $dlUrl = $m + $dlBaseUrl
            Write-Output "Downloading $assetName ($m)..."
            Invoke-WebRequest -Uri $dlUrl -OutFile $tmpZip -UseBasicParsing -TimeoutSec 60
            $hdr = [System.IO.File]::ReadAllBytes($tmpZip)
            if ($hdr.Length -lt 4 -or $hdr[0] -ne 0x50 -or $hdr[1] -ne 0x4B) {
                Write-Output "Invalid zip header from $m, retrying next mirror..."
                Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue
                continue
            }
            if ($expectedSha) {
                $actual = (Get-FileHash -Algorithm SHA256 $tmpZip).Hash.ToLower()
                if ($actual -ne $expectedSha) {
                    Write-Output "SHA-256 mismatch for $assetName, retrying next mirror..."
                    Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue
                    continue
                }
            }
            $ok = $true
            break
        } catch {
            Write-Output "Download failed ($m): $($_.Exception.Message)"
            Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue
        }
    }

    if ($ok -and (Test-Path $tmpZip)) {
        try {
            Write-Output "Installing $assetName ..."
            Expand-Archive -LiteralPath $tmpZip -DestinationPath $InstallDir -Force
            Write-Output "Installed cloud module: $id"
        } catch {
            Write-Output "Extract failed for ${id}: $($_.Exception.Message)"
        } finally {
            Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue
        }
    } else {
        Write-Output "Skipped $id (network unavailable; install later in Settings -> Cloud Modules)."
    }
}

exit 0
