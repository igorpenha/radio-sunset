$outFile = "E:\APPS CRIADOS\kilo-space\radio-sunset\tocando.txt"
$publicOutFile = Join-Path $PSScriptRoot "public\tocando.txt"
$lastTitle = ""
$lastHeartbeat = Get-Date
$linerProcessId = $null

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinApi {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@

Write-Host "Monitorando janela ativa para: $outFile (Ctrl+C para parar)" -ForegroundColor Cyan

while ($true) {
    $targetProcess = if ($linerProcessId) { Get-Process -Id $linerProcessId -ErrorAction SilentlyContinue } else { $null }
    if (-not $targetProcess -or -not $targetProcess.MainWindowHandle) {
        $candidates = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 })
        $linerProcessIds = @(Get-CimInstance Win32_Process |
            Where-Object { $_.ExecutablePath -match '(?i)\\liner[^\\]*\\' -and $_.CommandLine -notmatch '--type=' } |
            Select-Object -ExpandProperty ProcessId)
        $targetProcess = $candidates |
            Where-Object { $linerProcessIds -contains $_.Id -or $_.ProcessName -match 'liner' } |
            Select-Object -First 1
        if (-not $targetProcess) {
            $targetProcess = $candidates |
                Where-Object { $_.MainWindowTitle -match '(?i)\bliner\b' } |
                Select-Object -First 1
        }
        if ($targetProcess) {
            $linerProcessId = $targetProcess.Id
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Liner detectado (PID $linerProcessId): prioridade de metadados ativa." -ForegroundColor Cyan
        }
    }

    $source = "Liner"
    if ($targetProcess) {
        $title = $targetProcess.MainWindowTitle.Trim()
    } else {
        $source = "janela ativa"
        $hwnd = [WinApi]::GetForegroundWindow()
        $title = ""
        $foregroundProcessName = ""
        if ($hwnd -ne [IntPtr]::Zero) {
            $sb = New-Object System.Text.StringBuilder 512
            [void][WinApi]::GetWindowText($hwnd, $sb, $sb.Capacity)
            $title = $sb.ToString().Trim()
            $foregroundProcessId = 0
            [void][WinApi]::GetWindowThreadProcessId($hwnd, [ref]$foregroundProcessId)
            $foregroundProcess = Get-Process -Id $foregroundProcessId -ErrorAction SilentlyContinue
            if ($foregroundProcess) { $foregroundProcessName = $foregroundProcess.ProcessName.ToLower() }
        }
        $ignoredProcesses = @("butt", "powershell", "pwsh", "windowsterminal", "cmd", "code", "code-insiders", "explorer", "applicationframehost", "searchhost", "shellexperiencehost")
        if ($ignoredProcesses -contains $foregroundProcessName) { $title = "" }
    }

    $clean = $title -replace '\s*-\s*(Google Chrome|Microsoft Edge|Mozilla Firefox|Brave|Spotify).*$',''
    $clean = $clean.Trim()
    $parts = $clean -split '\s+-\s+', 2
    if ($parts.Length -eq 2 -and $parts[0].Trim().Length -gt 1 -and $parts[1].Trim().Length -gt 1 -and $clean -notmatch '\|' -and $clean -ne 'Radio Sunset - Ao Vivo') {
        $now = Get-Date
        if ($clean -ne $lastTitle) {
            $lastTitle = $clean
            Set-Content -Path $outFile -Value $clean -Encoding UTF8
            Set-Content -Path $publicOutFile -Value $clean -Encoding UTF8
            $lastHeartbeat = $now
            Write-Host "[$($now.ToString('HH:mm:ss'))] Mudança detectada ($source): $clean" -ForegroundColor Green
        } elseif (($now - $lastHeartbeat).TotalSeconds -ge 30) {
            [System.IO.File]::SetLastWriteTime($outFile, $now)
            [System.IO.File]::SetLastWriteTime($publicOutFile, $now)
            $lastHeartbeat = $now
        }
    }

    Start-Sleep -Seconds 1
}
