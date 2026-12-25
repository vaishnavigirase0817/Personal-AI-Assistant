param(
  [ValidateSet('list-windows', 'read-ui', 'click-control', 'type-control', 'screenshot', 'window-op', 'mouse-action', 'keyboard-action', 'discover-apps')]
  [string]$Command = 'list-windows',
  [string]$ProcessName = '',
  [string]$TitleContains = '',
  [string]$ControlName = '',
  [string]$AutomationId = '',
  [string]$ControlType = '',
  [string]$TextValue = '',
  [string]$OutputPath = '',
  [int]$MaxElements = 60,
  [string]$Operation = '',
  [int]$CoordX = -99999,
  [int]$CoordY = -99999,
  [int]$Width = 0,
  [int]$Height = 0,
  [int]$ScrollDelta = 0,
  [string]$Keys = '',
  [string]$Query = '',
  [string]$DiscoverySource = 'all'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing

if (-not ('AstrixWin32Native' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AstrixWin32Native {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsZoomed(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);

  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
}

function Convert-ToSendKeysLiteral {
  param([string]$Text)
  $sb = [System.Text.StringBuilder]::new()
  foreach ($ch in $Text.ToCharArray()) {
    switch ($ch) {
      '+' { $null = $sb.Append('{+}') }
      '^' { $null = $sb.Append('{^}') }
      '%' { $null = $sb.Append('{%}') }
      '~' { $null = $sb.Append('{~}') }
      '(' { $null = $sb.Append('{(}') }
      ')' { $null = $sb.Append('{)}') }
      '{' { $null = $sb.Append('{{}') }
      '}' { $null = $sb.Append('{}}') }
      '[' { $null = $sb.Append('{[}') }
      ']' { $null = $sb.Append('{]}') }
      "`r" { }
      "`n" { $null = $sb.Append('{ENTER}') }
      "`t" { $null = $sb.Append('{TAB}') }
      default { $null = $sb.Append($ch) }
    }
  }
  return $sb.ToString()
}

function Convert-ToSendKeysChord {
  param([string]$Chord)
  $parts = $Chord.ToUpperInvariant().Split('+') | Where-Object { $_ }
  if ($parts.Count -eq 0) { return $null }
  $prefix = ''
  $keyPart = $parts[$parts.Count - 1]
  for ($i = 0; $i -lt ($parts.Count - 1); $i++) {
    switch ($parts[$i]) {
      'CTRL' { $prefix += '^' }
      'CONTROL' { $prefix += '^' }
      'ALT' { $prefix += '%' }
      'SHIFT' { $prefix += '+' }
      default { return $null }
    }
  }
  $specialMap = @{
    'ENTER' = '{ENTER}'
    'RETURN' = '{ENTER}'
    'TAB' = '{TAB}'
    'ESC' = '{ESC}'
    'ESCAPE' = '{ESC}'
    'SPACE' = ' '
    'BACKSPACE' = '{BS}'
    'BS' = '{BS}'
    'DELETE' = '{DEL}'
    'DEL' = '{DEL}'
    'HOME' = '{HOME}'
    'END' = '{END}'
    'PGUP' = '{PGUP}'
    'PAGEUP' = '{PGUP}'
    'PGDN' = '{PGDN}'
    'PAGEDOWN' = '{PGDN}'
    'UP' = '{UP}'
    'DOWN' = '{DOWN}'
    'LEFT' = '{LEFT}'
    'RIGHT' = '{RIGHT}'
  }
  if ($specialMap.ContainsKey($keyPart)) {
    return "$prefix$($specialMap[$keyPart])"
  }
  if ($keyPart -match '^F([1-9]|1[0-2])$') {
    return "$prefix{$keyPart}"
  }
  if ($keyPart -match '^[A-Z0-9]$') {
    return "$prefix$($keyPart.ToLowerInvariant())"
  }
  return $null
}

function Get-InstalledAppsDiscovery {
  param([string]$SearchQuery, [string]$SourceFilter, [int]$Limit = 12)
  $items = [System.Collections.ArrayList]::new()
  $seen = @{}
  $qLower = if ($SearchQuery) { $SearchQuery.Trim().ToLowerInvariant() } else { '' }
  $tokens = @($qLower -split '\s+' | Where-Object { $_ })

  $wsh = $null
  try { $wsh = New-Object -ComObject WScript.Shell } catch {}

  function Add-AppCandidate {
    param([string]$Name, [string]$Source, [string]$ShortcutPath, [string]$ExecutablePath, [string]$Arguments, [string]$Aumid)
    $cleanName = if ($Name) { $Name.Trim() } else { '' }
    if (-not $cleanName) { return }
    if ($cleanName -match 'uninstall|remove|help|manual|readme') { return }
    $haystack = "$cleanName $([System.IO.Path]::GetFileNameWithoutExtension($ExecutablePath))".ToLowerInvariant()
    if ($tokens.Count -gt 0) {
      foreach ($tok in $tokens) {
        if (-not $haystack.Contains($tok)) { return }
      }
    }
    $dedupeKey = "$($cleanName.ToLowerInvariant())|$($ExecutablePath.ToLowerInvariant())|$($Aumid.ToLowerInvariant())"
    if ($seen.ContainsKey($dedupeKey)) { return }
    $seen[$dedupeKey] = $true
    $score = 0
    if ($qLower -and $cleanName.ToLowerInvariant() -eq $qLower) { $score += 100 }
    elseif ($qLower -and $cleanName.ToLowerInvariant().StartsWith($qLower)) { $score += 60 }
    elseif ($qLower) { $score += 30 }
    if ($Source -eq 'desktop') { $score += 20 }
    elseif ($Source -eq 'start_menu') { $score += 15 }
    elseif ($Source -eq 'registry') { $score += 10 }
    $null = $items.Add([pscustomobject]@{
      name = $cleanName
      source = $Source
      shortcutPath = $ShortcutPath
      executablePath = $ExecutablePath
      arguments = $Arguments
      appUserModelId = $Aumid
      score = $score
    })
  }

  function Scan-ShortcutFolder {
    param([string]$DirPath, [string]$SourceLabel, [int]$MaxDepth = 2)
    if (-not $DirPath -or -not (Test-Path $DirPath)) { return }
    Get-ChildItem -Path $DirPath -Depth $MaxDepth -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Extension -in '.lnk', '.url' } |
      Select-Object -First 300 |
      ForEach-Object {
        $full = $_.FullName
        $base = $_.BaseName
        if ($_.Extension -ieq '.lnk' -and $null -ne $wsh) {
          try {
            $sc = $wsh.CreateShortcut($full)
            Add-AppCandidate -Name $base -Source $SourceLabel -ShortcutPath $full -ExecutablePath ([string]$sc.TargetPath) -Arguments ([string]$sc.Arguments) -Aumid ''
          } catch {}
        } else {
          Add-AppCandidate -Name $base -Source $SourceLabel -ShortcutPath $full -ExecutablePath '' -Arguments '' -Aumid ''
        }
      }
  }

  if ($SourceFilter -eq 'all' -or $SourceFilter -eq 'desktop') {
    $desktopDirs = @(
      [Environment]::GetFolderPath('Desktop'),
      [Environment]::GetFolderPath('CommonDesktopDirectory')
    )
    if ($env:OneDrive) { $desktopDirs += (Join-Path $env:OneDrive 'Desktop') }
    foreach ($d in ($desktopDirs | Where-Object { $_ } | Select-Object -Unique)) {
      Scan-ShortcutFolder -DirPath $d -SourceLabel 'desktop' -MaxDepth 1
    }
  }

  if ($SourceFilter -eq 'all' -or $SourceFilter -eq 'start_menu') {
    $startDirs = @(
      (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'),
      (Join-Path ([Environment]::GetFolderPath('CommonStartMenu')) 'Programs')
    )
    foreach ($sd in ($startDirs | Where-Object { $_ } | Select-Object -Unique)) {
      Scan-ShortcutFolder -DirPath $sd -SourceLabel 'start_menu' -MaxDepth 3
    }
  }

  if ($SourceFilter -eq 'all' -or $SourceFilter -eq 'registry') {
    foreach ($regRoot in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths')) {
      if (Test-Path $regRoot) {
        Get-ChildItem -Path $regRoot -ErrorAction SilentlyContinue | ForEach-Object {
          try {
            $exeVal = [string](Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue).'(default)'
            $cleanExe = $exeVal.Trim('"')
            $appName = $_.PSChildName -replace '\.exe$',''
            if ($cleanExe -and (Test-Path $cleanExe)) {
              Add-AppCandidate -Name $appName -Source 'registry' -ShortcutPath '' -ExecutablePath $cleanExe -Arguments '' -Aumid ''
            }
          } catch {}
        }
      }
    }
  }

  if ($SourceFilter -eq 'all' -or $SourceFilter -eq 'uwp') {
    try {
      Get-StartApps | ForEach-Object {
        Add-AppCandidate -Name ([string]$_.Name) -Source 'uwp' -ShortcutPath '' -ExecutablePath '' -Arguments '' -Aumid ([string]$_.AppID)
      }
    } catch {}
  }

  $sorted = @($items | Sort-Object -Property @{ Expression = { $_.score }; Descending = $true }, @{ Expression = { $_.name }; Descending = $false } | Select-Object -First $Limit | ForEach-Object {
    @{
      name = $_.name
      source = $_.source
      shortcutPath = $_.shortcutPath
      executablePath = $_.executablePath
      arguments = $_.arguments
      appUserModelId = $_.appUserModelId
    }
  })
  return ,$sorted
}

function Write-JsonResult {
  param([hashtable]$Payload)
  Write-Output ($Payload | ConvertTo-Json -Depth 6 -Compress)
  exit 0
}

function Get-MatchingWindows {
  param([string]$ProcFilter, [string]$TitleFilter)
  $fg = [AstrixWin32Native]::GetForegroundWindow()
  $procs = Get-Process | Where-Object {
    $_.MainWindowHandle -ne [IntPtr]::Zero -and $_.MainWindowTitle
  }
  $matched = [System.Collections.ArrayList]::new()
  foreach ($p in $procs) {
    $procMatch = (-not $ProcFilter) -or ($p.ProcessName -like "*$ProcFilter*")
    $titleMatch = (-not $TitleFilter) -or ($p.MainWindowTitle -like "*$TitleFilter*")
    if ($procMatch -and $titleMatch) {
      $rect = New-Object AstrixWin32Native+RECT
      $null = [AstrixWin32Native]::GetWindowRect($p.MainWindowHandle, [ref]$rect)
      $isMin = [AstrixWin32Native]::IsIconic($p.MainWindowHandle)
      $isFg = ($p.MainWindowHandle -eq $fg)
      $null = $matched.Add([pscustomobject]@{
        pid = [int]$p.Id
        processName = [string]$p.ProcessName
        title = [string]$p.MainWindowTitle
        handle = [int64]$p.MainWindowHandle
        isForeground = $isFg
        isMinimized = $isMin
        sortRank = $(if ($isFg) { 0 } elseif (-not $isMin) { 1 } else { 2 })
        bounds = @{
          left = $rect.Left
          top = $rect.Top
          right = $rect.Right
          bottom = $rect.Bottom
          width = [Math]::Max(0, $rect.Right - $rect.Left)
          height = [Math]::Max(0, $rect.Bottom - $rect.Top)
        }
      })
    }
  }
  $ordered = @($matched | Sort-Object -Property @{ Expression = { $_.sortRank }; Descending = $false }, @{ Expression = { $_.title }; Descending = $false } | ForEach-Object {
    @{
      pid = $_.pid
      processName = $_.processName
      title = $_.title
      handle = $_.handle
      isForeground = $_.isForeground
      isMinimized = $_.isMinimized
      bounds = $_.bounds
    }
  })
  return ,$ordered
}

function Get-ProcessChildWindows {
  param(
    [int]$TargetPid,
    [int64]$MainHandle,
    [System.Windows.Automation.AutomationElement]$MainElement = $null
  )
  $seenHandles = @{}
  $dialogs = [System.Collections.ArrayList]::new()

  $collectWindow = {
    param($w)
    try {
      $h = [int64]$w.Current.NativeWindowHandle
      $ct = [string]$w.Current.ControlType.ProgrammaticName
      $nm = if ($w.Current.Name) { [string]$w.Current.Name.Trim() } else { '' }
      if ($h -ne 0 -and $h -ne $MainHandle -and -not $seenHandles.ContainsKey($h) -and ($nm -or $ct -match 'Window|Dialog')) {
        $seenHandles[$h] = $true
        $null = $dialogs.Add(@{
          handle = $h
          title = $nm
          controlType = ($ct -replace '^ControlType\.', '')
          className = [string]$w.Current.ClassName
        })
      }
    } catch {}
  }

  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $pidCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
    $TargetPid
  )
  $topWindows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCond)
  foreach ($w in $topWindows) { & $collectWindow $w }

  if ($null -ne $MainElement) {
    $winCond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Window
    )
    $childWindows = $MainElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $winCond)
    foreach ($w in $childWindows) { & $collectWindow $w }
  }

  return ,$dialogs.ToArray()
}

function Inspect-WindowElements {
  param([System.Windows.Automation.AutomationElement]$RootEl, [int]$Limit)
  $elements = [System.Collections.ArrayList]::new()
  $buttons = [System.Collections.ArrayList]::new()
  $texts = [System.Collections.ArrayList]::new()
  $inputs = [System.Collections.ArrayList]::new()

  $all = $RootEl.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
  )
  for ($i = 0; $i -lt $all.Count -and $elements.Count -lt $Limit; $i++) {
    $el = $all[$i]
    try {
      $ct = ($el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '')
      $nm = if ($el.Current.Name) { [string]$el.Current.Name.Trim() } else { '' }
      $aid = if ($el.Current.AutomationId) { [string]$el.Current.AutomationId.Trim() } else { '' }
      $enabled = [bool]$el.Current.IsEnabled
      $offscreen = [bool]$el.Current.IsOffscreen

      if ($nm -or $aid) {
        $item = @{
          name = $nm
          automationId = $aid
          controlType = $ct
          isEnabled = $enabled
          isOffscreen = $offscreen
        }
        $null = $elements.Add($item)
        if ($ct -eq 'Button' -and $nm) {
          $null = $buttons.Add($item)
        } elseif ($ct -eq 'Text' -and $nm -and -not $texts.Contains($nm) -and $texts.Count -lt 25) {
          $null = $texts.Add($nm)
        } elseif (($ct -eq 'Edit' -or $ct -eq 'Document') -and ($nm -or $aid)) {
          $null = $inputs.Add($item)
        }
      }
    } catch {
      # Skip volatile UIA node
    }
  }

  return @{
    elements = $elements.ToArray()
    buttons = $buttons.ToArray()
    texts = $texts.ToArray()
    inputs = $inputs.ToArray()
  }
}

try {
  if ($Command -eq 'discover-apps') {
    $limitCount = if ($MaxElements -gt 0 -and $MaxElements -le 50) { $MaxElements } else { 12 }
    $apps = Get-InstalledAppsDiscovery -SearchQuery $Query -SourceFilter $DiscoverySource -Limit $limitCount
    Write-JsonResult @{
      ok = $true
      command = 'discover-apps'
      count = $apps.Count
      apps = $apps
    }
  }

  if ($Command -eq 'list-windows') {
    $wins = Get-MatchingWindows -ProcFilter $ProcessName -TitleFilter $TitleContains
    Write-JsonResult @{
      ok = ($wins.Count -gt 0)
      command = 'list-windows'
      count = $wins.Count
      windows = $wins
    }
  }

  if ($Command -eq 'keyboard-action') {
    Add-Type -AssemblyName System.Windows.Forms
    if ($ProcessName -or $TitleContains) {
      $wins = Get-MatchingWindows -ProcFilter $ProcessName -TitleFilter $TitleContains
      if ($wins.Count -eq 0) {
        Write-JsonResult @{ ok = $false; command = 'keyboard-action'; errorCode = 'window_not_found'; message = 'No matching target window found to receive keyboard input.' }
      }
      $hwndTarget = [IntPtr]::new([int64]$wins[0].handle)
      if ([AstrixWin32Native]::IsIconic($hwndTarget)) {
        $null = [AstrixWin32Native]::ShowWindow($hwndTarget, 9)
      }
      $null = [AstrixWin32Native]::SetForegroundWindow($hwndTarget)
      Start-Sleep -Milliseconds 120
    }
    if ($Operation -eq 'press_keys') {
      $seq = Convert-ToSendKeysChord -Chord $Keys
      if (-not $seq) {
        Write-JsonResult @{ ok = $false; command = 'keyboard-action'; errorCode = 'unsupported_hotkey'; message = "Unsupported or unsafe key chord '$Keys'." }
      }
      [System.Windows.Forms.SendKeys]::SendWait($seq)
      Write-JsonResult @{ ok = $true; command = 'keyboard-action'; mode = 'press_keys'; keys = $Keys }
    }
    $literal = Convert-ToSendKeysLiteral -Text $TextValue
    [System.Windows.Forms.SendKeys]::SendWait($literal)
    Write-JsonResult @{ ok = $true; command = 'keyboard-action'; mode = 'type_text'; length = $TextValue.Length }
  }

  $windows = Get-MatchingWindows -ProcFilter $ProcessName -TitleFilter $TitleContains
  if ($windows.Count -eq 0) {
    if ($Command -eq 'mouse-action' -and $CoordX -ge 0 -and $CoordY -ge 0) {
      $target = $null
      $hwnd = [IntPtr]::Zero
    } else {
      Write-JsonResult @{
        ok = $false
        command = $Command
        errorCode = 'window_not_found'
        message = 'No running desktop window matched the specified target.'
        windows = @()
      }
    }
  } else {
    $target = $windows[0]
    $hwnd = [IntPtr]::new([int64]$target.handle)
  }

  if ($Command -eq 'window-op') {
    if ($Operation -eq 'close') {
      if ($target.processName -match '^(explorer|csrss|winlogon|lsass|services|smss|dwm|taskmgr)$' -and (-not $target.title -or $target.title -eq 'Program Manager')) {
        Write-JsonResult @{ ok = $false; command = 'window-op'; errorCode = 'protected_process'; message = 'Closing core Windows shell processes is blocked.' }
      }
      $null = [AstrixWin32Native]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
      Start-Sleep -Milliseconds 300
      $remaining = Get-MatchingWindows -ProcFilter $target.processName -TitleFilter $target.title
      Write-JsonResult @{
        ok = $true
        command = 'window-op'
        operation = 'close'
        verified = ($remaining.Count -eq 0)
        window = $target
        message = if ($remaining.Count -eq 0) { "Closed '$($target.title)' gracefully." } else { "Sent close request to '$($target.title)' (window still open - may have unsaved prompt)." }
      }
    }
    if ($Operation -eq 'minimize') { $null = [AstrixWin32Native]::ShowWindow($hwnd, 6) }
    elseif ($Operation -eq 'maximize') { $null = [AstrixWin32Native]::ShowWindow($hwnd, 3) }
    elseif ($Operation -eq 'restore') { $null = [AstrixWin32Native]::ShowWindow($hwnd, 9) }
    elseif ($Operation -eq 'focus') {
      if ([AstrixWin32Native]::IsIconic($hwnd)) { $null = [AstrixWin32Native]::ShowWindow($hwnd, 9) }
      $null = [AstrixWin32Native]::SetForegroundWindow($hwnd)
    }
    elseif ($Operation -eq 'move' -or $Operation -eq 'resize') {
      if ([AstrixWin32Native]::IsIconic($hwnd)) { $null = [AstrixWin32Native]::ShowWindow($hwnd, 9) }
      $nx = if ($CoordX -gt -99999) { $CoordX } else { $target.bounds.left }
      $ny = if ($CoordY -gt -99999) { $CoordY } else { $target.bounds.top }
      $nw = if ($Width -gt 0) { $Width } else { $target.bounds.width }
      $nh = if ($Height -gt 0) { $Height } else { $target.bounds.height }
      $null = [AstrixWin32Native]::MoveWindow($hwnd, $nx, $ny, $nw, $nh, $true)
    } else {
      Write-JsonResult @{ ok = $false; command = 'window-op'; errorCode = 'unsupported_operation'; message = "Unknown window operation '$Operation'." }
    }
    Start-Sleep -Milliseconds 150
    $afterList = @(Get-MatchingWindows -ProcFilter $target.processName | Where-Object { $_.handle -eq $target.handle })
    $afterWin = if ($afterList.Count -gt 0) { $afterList[0] } else { $target }
    $isMinNow = [AstrixWin32Native]::IsIconic($hwnd)
    $isZoomed = [AstrixWin32Native]::IsZoomed($hwnd)
    $isFgNow = ([AstrixWin32Native]::GetForegroundWindow() -eq $hwnd)
    $verified = $true
    if ($Operation -eq 'minimize') { $verified = [bool]$isMinNow }
    elseif ($Operation -eq 'maximize') { $verified = [bool]$isZoomed }
    elseif ($Operation -eq 'restore') { $verified = (-not [bool]$isMinNow) }
    elseif ($Operation -eq 'focus') { $verified = [bool]$isFgNow }
    Write-JsonResult @{
      ok = $true
      command = 'window-op'
      operation = $Operation
      verified = $verified
      isMaximized = [bool]$isZoomed
      window = $afterWin
    }
  }

  if ($Command -eq 'mouse-action') {
    $clickX = $CoordX
    $clickY = $CoordY
    $methodUsed = 'coordinates'

    if ($Operation -ne 'scroll' -and ($ControlName -or $AutomationId) -and $null -ne $target) {
      $elRoot = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      $allNodes = $elRoot.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      $foundNode = $null
      foreach ($cand in $allNodes) {
        try {
          $cn = if ($cand.Current.Name) { [string]$cand.Current.Name.Trim() } else { '' }
          $ca = if ($cand.Current.AutomationId) { [string]$cand.Current.AutomationId.Trim() } else { '' }
          if (((-not $ControlName) -or ($cn -eq $ControlName)) -and ((-not $AutomationId) -or ($ca -eq $AutomationId)) -and ($cn -or $ca)) {
            $foundNode = $cand
            break
          }
        } catch {}
      }
      if ($null -eq $foundNode) {
        Write-JsonResult @{ ok = $false; command = 'mouse-action'; errorCode = 'control_not_found'; message = "Control '$ControlName$AutomationId' not found." }
      }
      if ($Operation -eq 'click') {
        $invPat = $null
        if ($foundNode.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPat)) {
          $invPat.Invoke()
          Write-JsonResult @{ ok = $true; command = 'mouse-action'; action = 'click'; method = 'InvokePattern'; window = $target }
        }
      }
      $rBox = $foundNode.Current.BoundingRectangle
      if ($rBox.Width -le 0 -or $rBox.Height -le 0) {
        Write-JsonResult @{ ok = $false; command = 'mouse-action'; errorCode = 'control_no_bounds'; message = 'Matched UI control has no visible screen rectangle.' }
      }
      $clickX = [int]([Math]::Round($rBox.Left + ($rBox.Width / 2.0)))
      $clickY = [int]([Math]::Round($rBox.Top + ($rBox.Height / 2.0)))
      $methodUsed = 'uia_bounds_mouse'
    }

    if ($null -ne $target -and $hwnd -ne [IntPtr]::Zero) {
      if ([AstrixWin32Native]::IsIconic($hwnd)) { $null = [AstrixWin32Native]::ShowWindow($hwnd, 9) }
      $null = [AstrixWin32Native]::SetForegroundWindow($hwnd)
      Start-Sleep -Milliseconds 100
      if ($Operation -eq 'scroll' -and $clickX -lt 0) {
        $clickX = [int]([Math]::Round($target.bounds.left + ($target.bounds.width / 2.0)))
        $clickY = [int]([Math]::Round($target.bounds.top + ($target.bounds.height / 2.0)))
      }
    }

    if ($clickX -ge 0 -and $clickY -ge 0) {
      $null = [AstrixWin32Native]::SetCursorPos($clickX, $clickY)
      Start-Sleep -Milliseconds 40
    }
    if ($Operation -eq 'scroll') {
      [AstrixWin32Native]::mouse_event(0x0800, 0, 0, [uint32]([BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$ScrollDelta), 0)), [UIntPtr]::Zero)
      Write-JsonResult @{ ok = $true; command = 'mouse-action'; action = 'scroll'; scrollDelta = $ScrollDelta; x = $clickX; y = $clickY; window = $target }
    } elseif ($Operation -eq 'right_click') {
      [AstrixWin32Native]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
      [AstrixWin32Native]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
    } elseif ($Operation -eq 'double_click') {
      [AstrixWin32Native]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
      [AstrixWin32Native]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 60
      [AstrixWin32Native]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
      [AstrixWin32Native]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    } else {
      [AstrixWin32Native]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
      [AstrixWin32Native]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    }
    Write-JsonResult @{ ok = $true; command = 'mouse-action'; action = $Operation; method = $methodUsed; x = $clickX; y = $clickY; window = $target }
  }

  if ($Command -eq 'screenshot') {
    if (-not $OutputPath) {
      Write-JsonResult @{ ok = $false; command = 'screenshot'; errorCode = 'missing_output_path'; message = 'OutputPath is required.' }
    }
    $b = $target.bounds
    if ($b.width -le 0 -or $b.height -le 0 -or $target.isMinimized) {
      Write-JsonResult @{
        ok = $false
        command = 'screenshot'
        errorCode = 'window_minimized'
        message = "Matched window '$($target.title)' is minimized or has zero bounds."
      }
    }
    $bmp = New-Object System.Drawing.Bitmap($b.width, $b.height)
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $gfx.CopyFromScreen($b.left, $b.top, 0, 0, (New-Object System.Drawing.Size($b.width, $b.height)))
      $bmp.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $gfx.Dispose()
      $bmp.Dispose()
    }
    Write-JsonResult @{
      ok = $true
      command = 'screenshot'
      window = $target
      outputPath = $OutputPath
      width = $b.width
      height = $b.height
    }
  }

  $el = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $ownedDialogs = Get-ProcessChildWindows -TargetPid $target.pid -MainHandle $target.handle -MainElement $el

  if ($Command -eq 'read-ui') {
    $scan = Inspect-WindowElements -RootEl $el -Limit $MaxElements
    $dialogDetails = [System.Collections.ArrayList]::new()
    foreach ($dlg in $ownedDialogs) {
      try {
        $dlgEl = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new([int64]$dlg.handle))
        $dlgScan = Inspect-WindowElements -RootEl $dlgEl -Limit 30
        $null = $dialogDetails.Add(@{
          handle = $dlg.handle
          title = $dlg.title
          className = $dlg.className
          buttons = $dlgScan.buttons
          texts = $dlgScan.texts
        })
      } catch {
        $null = $dialogDetails.Add($dlg)
      }
    }

    $nonChromeButtons = @($scan.buttons | Where-Object { $_.name -notin @('Minimize', 'Maximize', 'Restore', 'Close') })
    Write-JsonResult @{
      ok = $true
      command = 'read-ui'
      window = $target
      rendererAccessibilityExposed = ($nonChromeButtons.Count -gt 0 -or $scan.texts.Count -gt 0 -or $scan.inputs.Count -gt 0)
      elementCount = $scan.elements.Count
      buttons = $scan.buttons
      texts = $scan.texts
      inputs = $scan.inputs
      dialogs = $dialogDetails.ToArray()
    }
  }

  # Locate control across main window + owned dialogs
  $searchRoots = @($el)
  foreach ($dlg in $ownedDialogs) {
    try {
      $searchRoots += [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new([int64]$dlg.handle))
    } catch {}
  }

  $matchedEl = $null
  foreach ($rootNode in $searchRoots) {
    $all = $rootNode.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($candidate in $all) {
      try {
        $cName = if ($candidate.Current.Name) { [string]$candidate.Current.Name.Trim() } else { '' }
        $cAuto = if ($candidate.Current.AutomationId) { [string]$candidate.Current.AutomationId.Trim() } else { '' }
        $cType = ($candidate.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '')
        $nameOk = (-not $ControlName) -or ($cName -eq $ControlName)
        $autoOk = (-not $AutomationId) -or ($cAuto -eq $AutomationId)
        $typeOk = (-not $ControlType) -or ($cType -eq $ControlType)
        if ($nameOk -and $autoOk -and $typeOk -and ($cName -or $cAuto)) {
          $matchedEl = $candidate
          break
        }
      } catch {}
    }
    if ($null -ne $matchedEl) { break }
  }

  if ($null -eq $matchedEl) {
    Write-JsonResult @{
      ok = $false
      command = $Command
      errorCode = 'control_not_found'
      message = "Could not locate accessible control matching '$ControlName$AutomationId' in '$($target.title)'."
      window = $target
    }
  }

  if ($Command -eq 'click-control') {
    $invPattern = $null
    if ($matchedEl.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPattern)) {
      $invPattern.Invoke()
      Write-JsonResult @{
        ok = $true
        command = 'click-control'
        method = 'InvokePattern'
        window = $target
        controlName = [string]$matchedEl.Current.Name
        automationId = [string]$matchedEl.Current.AutomationId
      }
    }
    Write-JsonResult @{
      ok = $false
      command = 'click-control'
      errorCode = 'invoke_unsupported'
      message = "Control '$($matchedEl.Current.Name)' does not expose UIA InvokePattern for accessible click."
      window = $target
    }
  }

  if ($Command -eq 'type-control') {
    $valPattern = $null
    if ($matchedEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valPattern)) {
      if ($valPattern.Current.IsReadOnly) {
        Write-JsonResult @{
          ok = $false
          command = 'type-control'
          errorCode = 'control_readonly'
          message = "Control '$($matchedEl.Current.Name)' is read-only."
        }
      }
      $valPattern.SetValue($TextValue)
      Write-JsonResult @{
        ok = $true
        command = 'type-control'
        method = 'ValuePattern'
        window = $target
        controlName = [string]$matchedEl.Current.Name
        automationId = [string]$matchedEl.Current.AutomationId
      }
    }
    Write-JsonResult @{
      ok = $false
      command = 'type-control'
      errorCode = 'value_unsupported'
      message = "Control '$($matchedEl.Current.Name)' does not expose UIA ValuePattern for accessible text input."
      window = $target
    }
  }
} catch {
  Write-JsonResult @{
    ok = $false
    command = $Command
    errorCode = 'uia_exception'
    message = $_.Exception.Message
  }
}
