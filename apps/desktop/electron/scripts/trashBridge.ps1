param(
  [Parameter(Mandatory = $true)]
  [string]$TargetPath,
  [ValidateSet('file', 'folder')]
  [string]$TargetType = 'folder'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName Microsoft.VisualBasic

try {
  if ($TargetType -eq 'folder') {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
      $TargetPath,
      [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
      [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
    )
  } else {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
      $TargetPath,
      [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
      [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
    )
  }

  Write-Output (@{
    ok = $true
    method = 'recycle_bin'
    targetPath = $TargetPath
    targetType = $TargetType
  } | ConvertTo-Json -Compress)
} catch {
  Write-Output (@{
    ok = $false
    method = 'recycle_bin'
    targetPath = $TargetPath
    message = $_.Exception.Message
  } | ConvertTo-Json -Compress)
  exit 1
}
