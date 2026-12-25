param(
  [string]$Locale = "en-US",
  [string]$WaveFile = ""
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
    [string]$Message,
    [int]$MaxAudioLevel = 0
  )
  Write-EventJson @{
    type          = "result"
    ok            = $Ok
    status        = $Status
    transcript    = $Transcript
    errorCode     = $ErrorCode
    message       = $Message
    maxAudioLevel = $MaxAudioLevel
  }
}

function Build-AstrixGrammars {
  $list = New-Object System.Collections.ArrayList

  $wakeChoices = New-Object System.Speech.Recognition.Choices @("Astrix", "Hey Astrix")
  $openVerbs = New-Object System.Speech.Recognition.Choices @("open", "launch", "start", "show")
  $targets = New-Object System.Speech.Recognition.Choices @(
    "Camera", "Windows Camera", "Webcam",
    "Chrome", "Google Chrome", "Instagram", "WhatsApp", "ChatGPT",
    "VS Code", "Visual Studio Code", "Antigravity", "Antigravity IDE",
    "Notepad", "Calculator", "Paint", "Edge", "Microsoft Edge", "File Explorer",
    "Downloads", "Downloads folder", "Desktop", "Desktop folder",
    "Documents", "Documents folder", "Pictures", "Music", "Videos",
    "YouTube", "GitHub", "Gmail", "Google",
    "PhonePe", "Google Pay", "Paytm"
  )

  $gOpen = New-Object System.Speech.Recognition.GrammarBuilder
  $gOpen.Append($openVerbs)
  $gOpen.Append($targets)
  $gOpenObj = New-Object System.Speech.Recognition.Grammar($gOpen)
  $gOpenObj.Weight = 0.85
  $null = $list.Add($gOpenObj)

  $gWakeOpen = New-Object System.Speech.Recognition.GrammarBuilder
  $gWakeOpen.Append($wakeChoices)
  $gWakeOpen.Append($openVerbs)
  $gWakeOpen.Append($targets)
  $gWakeOpenObj = New-Object System.Speech.Recognition.Grammar($gWakeOpen)
  $gWakeOpenObj.Weight = 0.85
  $null = $list.Add($gWakeOpenObj)

  $patterns = @(
    @("create a folder named", "on Desktop"),
    @("create a folder named", "on my Desktop"),
    @("create a folder named", "in Documents"),
    @("create a folder named", "in Downloads"),
    @("create folder named", "on Desktop"),
    @("make a folder named", "on Desktop"),
    @("delete the folder named", "on Desktop"),
    @("delete the folder named", "from Desktop"),
    @("delete folder", "on Desktop"),
    @("move the folder named", "to the Recycle Bin"),
    @("delete the file named", ""),
    @("search for", ""),
    @("search Google for", ""),
    @("open Chrome and search for", ""),
    @("open VS Code and write a", "program"),
    @("open VS Code and create a", "program"),
    @("open VS Code and open my Desktop folder", ""),
    @("open Antigravity and check whether its current task has finished", ""),
    @("in Antigravity continue the task", ""),
    @("continue the task", ""),
    @("pause task", ""),
    @("resume task", ""),
    @("cancel task", "")
  )

  foreach ($p in $patterns) {
    $prefix = $p[0]
    $suffix = $p[1]
    foreach ($withWake in @($false, $true)) {
      $gb = New-Object System.Speech.Recognition.GrammarBuilder
      if ($withWake) { $gb.Append($wakeChoices) }
      $gb.Append($prefix)
      if ($prefix -in @("create a folder named", "create folder named", "make a folder named", "delete the folder named", "delete folder", "move the folder named", "delete the file named", "search for", "search Google for", "open Chrome and search for", "open VS Code and write a", "open VS Code and create a")) {
        $gb.AppendDictation()
      }
      if ($suffix) {
        $gb.Append($suffix)
      }
      $gObj = New-Object System.Speech.Recognition.Grammar($gb)
      $gObj.Weight = 0.8
      $null = $list.Add($gObj)
    }
  }

  # Note: Standalone DictationGrammar is intentionally omitted here because SAPI v8.0
  # free-form dictation hallucinates unrelated phrases on ambient laptop mic noise.
  # Command & wildcard patterns above handle structured voice commands cleanly.
  return $list
}

try {
  Add-Type -AssemblyName System.Speech

  $installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  if (-not $installed -or $installed.Count -eq 0) {
    Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "service-not-allowed" -Message "No Windows Speech Recognition language packs are installed on this PC."
    exit 0
  }

  $chosenRec = $null
  if ($Locale -and $Locale -ne "auto") {
    $chosenRec = $installed | Where-Object { $_.Culture.Name -ieq $Locale } | Select-Object -First 1
  }
  if (-not $chosenRec) {
    $sysCulture = [System.Globalization.CultureInfo]::CurrentCulture.Name
    $chosenRec = $installed | Where-Object { $_.Culture.Name -ieq $sysCulture } | Select-Object -First 1
  }
  if (-not $chosenRec) {
    $chosenRec = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -ieq "en" } | Select-Object -First 1
  }
  if (-not $chosenRec) {
    $chosenRec = $installed | Select-Object -First 1
  }

  $recognizer = New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosenRec.Culture)
  $subs = New-Object System.Collections.ArrayList

  try {
    foreach ($grammar in (Build-AstrixGrammars)) {
      $recognizer.LoadGrammar($grammar)
    }

    # Keep SAPI fallback conservative enough to reject noise/mismatched guesses
    foreach ($setting in @(
      @("CFGConfidenceRejectionThreshold", 48),
      @("LowConfidenceThreshold", 30),
      @("ResponseSpeed", 140),
      @("ComplexResponseSpeed", 260)
    )) {
      try { $recognizer.UpdateRecognizerSetting($setting[0], [int]$setting[1]) } catch {}
    }

    $recognizer.InitialSilenceTimeout = [TimeSpan]::FromSeconds(10)
    $recognizer.BabbleTimeout = [TimeSpan]::FromSeconds(14)
    $recognizer.EndSilenceTimeout = [TimeSpan]::FromSeconds(1.3)
    $recognizer.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromSeconds(1.6)

    if ($WaveFile) {
      if (-not (Test-Path $WaveFile)) {
        Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "audio-capture" -Message "Test audio file was not found."
        exit 0
      }
      $recognizer.SetInputToWaveFile($WaveFile)
    } else {
      try {
        $recognizer.SetInputToDefaultAudioDevice()
      } catch {
        Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "audio-capture" -Message "No active default microphone device was found. Check Windows Sound input settings."
        exit 0
      }
    }

    $state = [hashtable]::Synchronized(@{
      Completed          = $false
      FinalText          = ""
      BestHypothesis     = ""
      RejectedText       = ""
      RejectedConfidence = 0.0
      MaxAudioLevel      = 0
      AudioSamples       = 0
      SpeechDetected     = $false
      Rejected           = $false
      ErrorMessage       = ""
      LastLevelSent      = -1
      LastSentTicks      = [int64]0
    })
    $queue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()

    $s1 = Register-ObjectEvent -InputObject $recognizer -EventName AudioLevelUpdated -MessageData @{ State = $state; Queue = $queue } -Action {
      $st = $Event.MessageData.State
      $q = $Event.MessageData.Queue
      $lvl = [int]$EventArgs.AudioLevel
      $st.AudioSamples = $st.AudioSamples + 1
      if ($lvl -gt $st.MaxAudioLevel) { $st.MaxAudioLevel = $lvl }
      $nowTicks = [DateTime]::UtcNow.Ticks
      if (($nowTicks - $st.LastSentTicks) -gt 2000000 -and $lvl -ne $st.LastLevelSent) {
        $st.LastLevelSent = $lvl
        $st.LastSentTicks = $nowTicks
        $q.Enqueue((@{ type = "audio"; level = $lvl } | ConvertTo-Json -Compress))
      }
    }
    $null = $subs.Add($s1)

    $s2 = Register-ObjectEvent -InputObject $recognizer -EventName SpeechDetected -MessageData @{ State = $state; Queue = $queue } -Action {
      $Event.MessageData.State.SpeechDetected = $true
    }
    $null = $subs.Add($s2)

    $s3 = Register-ObjectEvent -InputObject $recognizer -EventName SpeechHypothesized -MessageData @{ State = $state; Queue = $queue } -Action {
      $t = if ($EventArgs.Result -and $EventArgs.Result.Text) { $EventArgs.Result.Text.Trim() } else { "" }
      if ($t) {
        $Event.MessageData.State.BestHypothesis = $t
        $Event.MessageData.Queue.Enqueue((@{ type = "interim"; text = $t } | ConvertTo-Json -Compress))
      }
    }
    $null = $subs.Add($s3)

    $s4 = Register-ObjectEvent -InputObject $recognizer -EventName SpeechRecognized -MessageData @{ State = $state; Queue = $queue } -Action {
      $t = if ($EventArgs.Result -and $EventArgs.Result.Text) { $EventArgs.Result.Text.Trim() } else { "" }
      if ($t) {
        $Event.MessageData.State.FinalText = $t
        $Event.MessageData.Queue.Enqueue((@{ type = "phase"; phase = "processing" } | ConvertTo-Json -Compress))
      }
    }
    $null = $subs.Add($s4)

    $s5 = Register-ObjectEvent -InputObject $recognizer -EventName SpeechRecognitionRejected -MessageData @{ State = $state } -Action {
      $st = $Event.MessageData.State
      $st.Rejected = $true
      if ($EventArgs.Result -and $EventArgs.Result.Text) {
        $st.RejectedText = $EventArgs.Result.Text.Trim()
        $st.RejectedConfidence = [double]$EventArgs.Result.Confidence
      } elseif ($EventArgs.Result -and $EventArgs.Result.Alternates.Count -gt 0) {
        $alt = $EventArgs.Result.Alternates[0]
        if ($alt -and $alt.Text) {
          $st.RejectedText = $alt.Text.Trim()
          $st.RejectedConfidence = [double]$alt.Confidence
        }
      }
    }
    $null = $subs.Add($s5)

    $s6 = Register-ObjectEvent -InputObject $recognizer -EventName RecognizeCompleted -MessageData @{ State = $state } -Action {
      if ($EventArgs.Error) {
        $Event.MessageData.State.ErrorMessage = $EventArgs.Error.Message
      }
      $Event.MessageData.State.Completed = $true
    }
    $null = $subs.Add($s6)

    Write-EventJson @{ type = "phase"; phase = "listening" }
    $recognizer.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Single)

    $deadline = [DateTime]::UtcNow.AddSeconds(22)
    while (-not $state.Completed -and [DateTime]::UtcNow -lt $deadline) {
      Start-Sleep -Milliseconds 60
      $line = $null
      while ($queue.TryDequeue([ref]$line)) {
        Write-Output $line
        [Console]::Out.Flush()
      }
    }

    if (-not $state.Completed) {
      $recognizer.RecognizeAsyncCancel()
      Start-Sleep -Milliseconds 150
    }

    $remLine = $null
    while ($queue.TryDequeue([ref]$remLine)) {
      Write-Output $remLine
      [Console]::Out.Flush()
    }

    $finalText = if ($state.FinalText) { $state.FinalText.Trim() } else { "" }
    $maxLvl = [int]$state.MaxAudioLevel
    if (-not $finalText -and $state.RejectedText -and $state.RejectedConfidence -ge 0.50 -and $state.RejectedText -match '^(?:(?:hey\s+)?astrix\s+)?(?:open|launch|start|create|delete|remove|move|search|continue|pause|resume|cancel)\s+\S+') {
      $finalText = $state.RejectedText
    }

    if ($finalText) {
      Write-ResultJson -Ok $true -Status "recognized" -Transcript $finalText -ErrorCode "" -Message "Speech recognized." -MaxAudioLevel $maxLvl
    } elseif ($state.ErrorMessage) {
      Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "audio-capture" -Message ("Windows Speech error: " + $state.ErrorMessage) -MaxAudioLevel $maxLvl
    } elseif (-not $WaveFile -and $state.AudioSamples -gt 5 -and $maxLvl -eq 0) {
      Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "audio-capture" -Message "Your microphone input level stayed at 0. Check whether your mic is muted or select your active microphone in Windows Sound Settings." -MaxAudioLevel 0
    } else {
      $hint = if ($state.BestHypothesis) { " (faintly heard: '" + $state.BestHypothesis + "')" } elseif ($state.RejectedText) { " (unclear audio: '" + $state.RejectedText + "')" } else { "" }
      Write-ResultJson -Ok $false -Status "no_speech" -Transcript "" -ErrorCode "no-speech" -Message ("Could not detect a clear command" + $hint + ". Speak clearly closer to your microphone and try again.") -MaxAudioLevel $maxLvl
    }
  } finally {
    foreach ($sub in $subs) {
      if ($sub) {
        Unregister-Event -SourceIdentifier $sub.Name -ErrorAction SilentlyContinue
        Remove-Job -Id $sub.Id -Force -ErrorAction SilentlyContinue
      }
    }
    $recognizer.Dispose()
  }
} catch {
  $msg = $_.Exception.Message
  if ($msg -match 'Access is denied|0x80070005') {
    Write-ResultJson -Ok $false -Status "denied" -Transcript "" -ErrorCode "not-allowed" -Message "Microphone permission was denied in Windows settings. Allow desktop apps to access your microphone."
  } else {
    Write-ResultJson -Ok $false -Status "error" -Transcript "" -ErrorCode "sapi_error" -Message ("Windows speech recognition failed: " + $msg)
  }
}
