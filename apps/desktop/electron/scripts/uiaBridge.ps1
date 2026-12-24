param(
  [ValidateSet('list-windows', 'read-ui', 'click-control', 'type-control', 'screenshot')]
  [string]$Command = 'list-windows',
  [string]$ProcessName = '',
  [string]$TitleContains = '',
  [string]$ControlName = '',
  [string]$AutomationId = '',
  [string]$ControlType = '',
  [string]$TextValue = '',
  [string]$OutputPath = '',
  [int]$MaxElements = 60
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
}
"@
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
      $null = $matched.Add(@{
        pid = [int]$p.Id
        processName = [string]$p.ProcessName
        title = [string]$p.MainWindowTitle
        handle = [int64]$p.MainWindowHandle
        isForeground = ($p.MainWindowHandle -eq $fg)
        isMinimized = [AstrixWin32Native]::IsIconic($p.MainWindowHandle)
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
  return ,$matched.ToArray()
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
  if ($Command -eq 'list-windows') {
    $wins = Get-MatchingWindows -ProcFilter $ProcessName -TitleFilter $TitleContains
    Write-JsonResult @{
      ok = ($wins.Count -gt 0)
      command = 'list-windows'
      count = $wins.Count
      windows = $wins
    }
  }

  $windows = Get-MatchingWindows -ProcFilter $ProcessName -TitleFilter $TitleContains
  if ($windows.Count -eq 0) {
    Write-JsonResult @{
      ok = $false
      command = $Command
      errorCode = 'window_not_found'
      message = 'No running desktop window matched the specified target.'
      windows = @()
    }
  }

  $target = $windows[0]
  $hwnd = [IntPtr]::new([int64]$target.handle)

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
