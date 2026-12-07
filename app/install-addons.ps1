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
$mirrors = @("https://gh-proxy.org/", "https://gh-proxy.com/", "")

$release = $null
foreach ($m in $mirrors) {
    try {
        $u = $m + $apiUrl
        Write-Output "Fetching cloud module catalog from $u ..."
        $release = Invoke-RestMethod -Uri $u -Headers @{ "User-Agent" = "FishPet-Unified-Installer" } -TimeoutSec 20
        if ($release -and $release.assets) { break }
    } catch {
        Write-Output "Catalog fetch failed ($m): $($_.Exception.Message)"
    }
}

if (-not $release -or -not $release.assets) {
    Write-Output "Warning: Offline or GitHub unreachable. Skipping cloud addons (you can install them anytime in Settings -> Cloud Modules)."
    exit 0
}

foreach ($id in $ids) {
    $assetName = "addon-$id.zip"
    $asset = $release.assets | Where-Object { $_.name -ieq $assetName } | Select-Object -First 1
    if (-not $asset) {
        Write-Output "Addon asset not found in release: $assetName"
        continue
    }

    $expectedSha = ""
    if ($asset.digest -and $asset.digest -match "sha256:([a-fA-F0-9]{64})") {
        $expectedSha = $Matches[1].ToLower()
    }
    if (-not $expectedSha) {
        $shaAsset = $release.assets | Where-Object { $_.name -ieq "$assetName.sha256" } | Select-Object -First 1
        if ($shaAsset) {
            foreach ($m in $mirrors) {
                try {
                    $txt = (Invoke-WebRequest -Uri ($m + $shaAsset.browser_download_url) -UseBasicParsing -TimeoutSec 15).Content
                    if ($txt -match "\b([a-fA-F0-9]{64})\b") { $expectedSha = $Matches[1].ToLower(); break }
                } catch {}
            }
        }
    }

    $tmpZip = Join-Path $env:TEMP "fishpet-$assetName"
    $ok = $false
    foreach ($m in $mirrors) {
        try {
            $dlUrl = $m + $asset.browser_download_url
            Write-Output "Downloading $assetName ..."
            Invoke-WebRequest -Uri $dlUrl -OutFile $tmpZip -UseBasicParsing -TimeoutSec 90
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
