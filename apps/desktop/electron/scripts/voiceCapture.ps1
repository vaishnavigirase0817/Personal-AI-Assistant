param(
  [string]$Locale = "en-US"
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-EventJson {
  param([hashtable]$Payload)
  Write-Output ($Payload | ConvertTo-Json -Compress)
  [Console]::Out.Flush()
}

function Write-ResultJson {
  param(
    [bool]$Ok,
    [string]$Status,
    [string]$Transcript,
    [string]$ErrorCode,
    [string]$Message
  )
  Write-EventJson @{
    type       = "result"
    ok         = $Ok
    status     = $Status
    transcript = $Transcript
    errorCode  = $ErrorCode
    message    = $Message
  }
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.SpeechRecognition.SpeechRecognizer, Windows.Media.SpeechRecognition, ContentType=WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]

  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

  function Start-WinRtTask {
    param($WinRtOp, [Type]$ResultType)
    return $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtOp))
  }

  function Await-WinRtOp {
    param($WinRtOp, [Type]$ResultType)
    $netTask = Start-WinRtTask -WinRtOp $WinRtOp -ResultType $ResultType
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }

  $supportedTags = [Windows.Media.SpeechRecognition.SpeechRecognizer]::SupportedGrammarLanguages | ForEach-Object { $_.LanguageTag }
  $recognizer = $null
  if ($Locale -and ($supportedTags -contains $Locale)) {
    $langObj = [Windows.Globalization.Language]::new($Locale)
    $recognizer = [Windows.Media.SpeechRecognition.SpeechRecognizer]::new($langObj)
  } else {
    $recognizer = [Windows.Media.SpeechRecognition.SpeechRecognizer]::new()
  }

  try {
    $recognizer.Timeouts.InitialSilenceTimeout = [TimeSpan]::FromSeconds(10)
    $recognizer.Timeouts.EndSilenceTimeout = [TimeSpan]::FromSeconds(1.5)
    $recognizer.Timeouts.BabbleTimeout = [TimeSpan]::Zero

    $compileRes = Await-WinRtOp ($recognizer.CompileConstraintsAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult])
    if ($compileRes.Status.ToString() -ne 'Success') {
      Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "compile_failed" -Message ("Windows speech constraints failed to compile: " + $compileRes.Status.ToString())
      exit 0
    }

    $lastPhase = "listening"
    Write-EventJson @{ type = "phase"; phase = "listening" }
    $recTask = Start-WinRtTask -WinRtOp ($recognizer.RecognizeAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionResult])
    while (-not $recTask.Wait(80)) {
      try {
        $curState = $recognizer.State.ToString()
        if ($curState -eq 'Processing' -and $lastPhase -ne 'processing') {
          $lastPhase = 'processing'
          Write-EventJson @{ type = "phase"; phase = "processing" }
        }
      } catch {
        # Ignore transient state reads if recognizer is completing.
      }
    }
    $recRes = $recTask.Result
    $recStatus = $recRes.Status.ToString()
    $text = if ($recRes.Text) { $recRes.Text.Trim() } else { "" }

    if ($recStatus -eq 'Success' -and $text) {
      Write-ResultJson -Ok $true -Status "recognized" -Transcript $text -ErrorCode "" -Message "Speech recognized."
    } elseif (
      $recStatus -eq 'TimeoutExceeded' -or
      $recStatus -eq 'Unknown' -or
      $recStatus -eq 'UserCanceled' -or
      ($recStatus -eq 'Success' -and -not $text)
    ) {
      Write-ResultJson -Ok $false -Status "no_speech" -Transcript "" -ErrorCode "no-speech" -Message "No clear speech was detected. Tap Start Listening and speak clearly into your microphone."
    } elseif ($recStatus -eq 'MicrophoneUnavailable') {
      Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "audio-capture" -Message "No working microphone input device was available."
    } elseif ($recStatus -eq 'NetworkFailure') {
      Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "network" -Message "Windows speech service could not reach the recognition server. Check your internet connection or switch to typed Command mode."
    } else {
      Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode ("winrt_" + $recStatus.ToLowerInvariant()) -Message ("Speech recognition ended with status: " + $recStatus)
    }
  } finally {
    $recognizer.Dispose()
  }
} catch {
  $inner = $_.Exception
  while ($inner.InnerException) {
    $inner = $inner.InnerException
  }
  $hres = ('0x{0:X8}' -f $inner.HResult)
  if ($hres -eq '0x80045509') {
    Write-ResultJson -Ok $false -Status "privacy_required" -Transcript "" -ErrorCode "speech-privacy-required" -Message "Windows Online Speech Recognition permission is turned off. Open Windows Speech Settings, enable 'Online speech recognition', and tap Start Listening again."
  } elseif ($hres -eq '0x80070005' -or $hres -eq '0x80045502') {
    Write-ResultJson -Ok $false -Status "denied" -Transcript "" -ErrorCode "not-allowed" -Message "Microphone permission was denied in Windows settings. Allow desktop apps to access your microphone."
  } elseif ($hres -eq '0x80045508' -or $hres -eq '0x80045512') {
    Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "audio-capture" -Message "No working microphone audio device was found."
  } else {
    Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode ("hresult_" + $hres) -Message ("Windows speech recognition failed (" + $hres + "): " + $inner.Message)
  }
}
