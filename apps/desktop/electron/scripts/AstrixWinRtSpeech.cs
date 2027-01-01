using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

public static class AstrixWinRtSpeech
{
    private static readonly object StdoutLock = new object();

    private const int CLSCTX_ALL = 23;
    private const int EDataFlow_eCapture = 1;
    private const int ERole_eConsole = 0;
    private const int ERole_eCommunications = 2;
    private const int AUDCLNT_SHAREMODE_SHARED = 0;
    private const int AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = unchecked((int)0x80000000);
    private const int AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
    private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
    private const int E_ACCESSDENIED = unchecked((int)0x80070005);

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object interfacePointer);
        int OpenPropertyStore(int stgmAccess, out IPropertyStore properties);
        int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    }

    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        int GetCount(out int cProps);
        int GetAt(int iProp, out PropertyKey pkey);
        int GetValue(ref PropertyKey key, out PropVariant pv);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey
    {
        public Guid fmtid;
        public int pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropVariant
    {
        public short vt;
        public short r1;
        public short r2;
        public short r3;
        public IntPtr p;
        public IntPtr p2;
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        int RegisterControlChangeNotify(IntPtr p);
        int UnregisterControlChangeNotify(IntPtr p);
        int GetChannelCount(out uint pnChannelCount);
        int SetMasterVolumeLevel(float f, ref Guid g);
        int SetMasterVolumeLevelScalar(float f, ref Guid g);
        int GetMasterVolumeLevel(out float pfLevelDB);
        int GetMasterVolumeLevelScalar(out float pfLevel);
        int SetChannelVolumeLevel(uint c, float f, ref Guid g);
        int SetChannelVolumeLevelScalar(uint c, float f, ref Guid g);
        int GetChannelVolumeLevel(uint c, out float f);
        int GetChannelVolumeLevelScalar(uint c, out float f);
        int SetMute(bool bMute, ref Guid g);
        int GetMute(out bool pbMute);
    }

    [Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        int Initialize(int ShareMode, int StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
        int GetBufferSize(out uint pNumBufferFrames);
        int GetStreamLatency(out long phnsLatency);
        int GetCurrentPadding(out uint pNumPaddingFrames);
        int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        int GetMixFormat(out IntPtr ppDeviceFormat);
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        int Start();
        int Stop();
        int Reset();
        int SetEventHandle(IntPtr eventHandle);
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        int ReleaseBuffer(uint NumFramesRead);
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    private sealed class MicHandle : IDisposable
    {
        public string Name = "Default Microphone";
        public int Volume = -1;
        public bool Muted = false;
        public bool Available = false;
        public bool PermissionDenied = false;
        public IMMDevice Device;
        private IAudioEndpointVolume _vol;

        public static bool IsWindowsMicConsentDenied()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"))
                {
                    if (key != null)
                    {
                        var val = key.GetValue("Value") as string;
                        if (!string.IsNullOrEmpty(val) && val.Equals("Deny", StringComparison.OrdinalIgnoreCase))
                        {
                            return true;
                        }
                    }
                }
                using (var nonPkg = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged"))
                {
                    if (nonPkg != null)
                    {
                        var val = nonPkg.GetValue("Value") as string;
                        if (!string.IsNullOrEmpty(val) && val.Equals("Deny", StringComparison.OrdinalIgnoreCase))
                        {
                            return true;
                        }
                    }
                }
            }
            catch { }
            return false;
        }

        public static MicHandle TryOpen()
        {
            var h = new MicHandle();
            h.PermissionDenied = IsWindowsMicConsentDenied();
            try
            {
                var clsid = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
                var t = Type.GetTypeFromCLSID(clsid);
                var en = (IMMDeviceEnumerator)Activator.CreateInstance(t);
                IMMDevice dev = null;
                int hr = en.GetDefaultAudioEndpoint(EDataFlow_eCapture, ERole_eConsole, out dev);
                if (hr == E_ACCESSDENIED)
                {
                    h.PermissionDenied = true;
                    return h;
                }
                if (hr != 0 || dev == null)
                {
                    hr = en.GetDefaultAudioEndpoint(EDataFlow_eCapture, ERole_eCommunications, out dev);
                    if (hr == E_ACCESSDENIED)
                    {
                        h.PermissionDenied = true;
                        return h;
                    }
                }
                if (hr != 0 || dev == null)
                {
                    return h;
                }

                h.Device = dev;
                h.Available = true;

                try
                {
                    IPropertyStore store;
                    if (dev.OpenPropertyStore(0, out store) == 0 && store != null)
                    {
                        var key = new PropertyKey
                        {
                            fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"),
                            pid = 14
                        };
                        PropVariant pv;
                        if (store.GetValue(ref key, out pv) == 0 && pv.p != IntPtr.Zero)
                        {
                            string friendly = Marshal.PtrToStringUni(pv.p);
                            if (!string.IsNullOrWhiteSpace(friendly))
                            {
                                h.Name = friendly.Trim();
                            }
                        }
                    }
                }
                catch { }

                try
                {
                    var iidVol = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
                    object oVol;
                    if (dev.Activate(ref iidVol, CLSCTX_ALL, IntPtr.Zero, out oVol) == 0 && oVol != null)
                    {
                        h._vol = (IAudioEndpointVolume)oVol;
                        float scalar;
                        if (h._vol.GetMasterVolumeLevelScalar(out scalar) == 0)
                        {
                            h.Volume = (int)Math.Round(scalar * 100.0);
                        }
                        bool muted;
                        if (h._vol.GetMute(out muted) == 0)
                        {
                            h.Muted = muted;
                        }
                    }
                }
                catch { }
            }
            catch (UnauthorizedAccessException)
            {
                h.PermissionDenied = true;
            }
            catch { }
            return h;
        }

        public bool SetVolumeAndUnmute(int targetPercent)
        {
            if (_vol == null) return false;
            try
            {
                int clamped = Math.Max(10, Math.Min(100, targetPercent));
                var empty = Guid.Empty;
                _vol.SetMute(false, ref empty);
                _vol.SetMasterVolumeLevelScalar(clamped / 100.0f, ref empty);
                float scalar;
                if (_vol.GetMasterVolumeLevelScalar(out scalar) == 0)
                {
                    Volume = (int)Math.Round(scalar * 100.0);
                }
                bool muted;
                if (_vol.GetMute(out muted) == 0)
                {
                    Muted = muted;
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public void Dispose()
        {
            if (_vol != null) { try { Marshal.ReleaseComObject(_vol); } catch { } _vol = null; }
            if (Device != null) { try { Marshal.ReleaseComObject(Device); } catch { } Device = null; }
        }
    }

    private static string JsonEscape(string s)
    {
        if (s == null) return "";
        var sb = new StringBuilder(s.Length + 8);
        foreach (char c in s)
        {
            switch (c)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\r': sb.Append("\\r"); break;
                case '\n': sb.Append("\\n"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < ' ') sb.AppendFormat("\\u{0:X4}", (int)c);
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    private static void WriteLineJson(string json)
    {
        lock (StdoutLock)
        {
            Console.WriteLine(json);
            Console.Out.Flush();
        }
    }

    private static void EmitResult(bool ok, string status, string transcript, string errorCode, string message, int maxAudioLevel, string micName, int micVolume)
    {
        WriteLineJson(
            "{\"type\":\"result\",\"ok\":" + (ok ? "true" : "false") +
            ",\"status\":\"" + JsonEscape(status) +
            "\",\"transcript\":\"" + JsonEscape(transcript) +
            "\",\"errorCode\":\"" + JsonEscape(errorCode) +
            "\",\"message\":\"" + JsonEscape(message) +
            "\",\"engine\":\"wasapi\"" +
            ",\"micName\":\"" + JsonEscape(micName) +
            "\",\"micVolume\":" + micVolume +
            ",\"maxAudioLevel\":" + maxAudioLevel + "}"
        );
    }

    private static void WritePcmWavFile(string path, IList<byte[]> chunks, int chunkLimit, int sampleRate)
    {
        int count = Math.Min(chunks.Count, chunkLimit);
        int totalBytes = 0;
        for (int i = 0; i < count; i++) totalBytes += chunks[i].Length;

        string parentDir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
        {
            Directory.CreateDirectory(parentDir);
        }

        string tempPath = path + ".tmp";
        using (var fs = File.Create(tempPath))
        using (var bw = new BinaryWriter(fs))
        {
            bw.Write(Encoding.ASCII.GetBytes("RIFF"));
            bw.Write(36 + totalBytes);
            bw.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
            bw.Write(16);
            bw.Write((ushort)1);
            bw.Write((ushort)1);
            bw.Write(sampleRate);
            bw.Write(sampleRate * 2);
            bw.Write((ushort)2);
            bw.Write((ushort)16);
            bw.Write(Encoding.ASCII.GetBytes("data"));
            bw.Write(totalBytes);
            for (int i = 0; i < count; i++)
            {
                bw.Write(chunks[i]);
            }
        }
        if (File.Exists(path)) File.Delete(path);
        File.Move(tempPath, path);
    }

    private static int CaptureWasapiVadWav(string outWavPath, string partialWavPath)
    {
        using (var mic = MicHandle.TryOpen())
        {
            WriteLineJson(
                "{\"type\":\"mic\",\"available\":" + (mic.Available ? "true" : "false") +
                ",\"name\":\"" + JsonEscape(mic.Name) +
                "\",\"volume\":" + mic.Volume +
                ",\"muted\":" + (mic.Muted ? "true" : "false") +
                ",\"permissionDenied\":" + (mic.PermissionDenied ? "true" : "false") + "}"
            );

            if (mic.PermissionDenied)
            {
                EmitResult(false, "denied", "", "not-allowed", "Microphone access is blocked in Windows Privacy Settings. Enable desktop microphone access and try again.", 0, mic.Name, mic.Volume);
                return 0;
            }
            if (!mic.Available || mic.Device == null)
            {
                EmitResult(false, "error", "", "audio-capture", "No active microphone device was found. Connect or enable a microphone in Windows Sound Settings.", 0, mic.Name, mic.Volume);
                return 0;
            }
            if (mic.Muted)
            {
                EmitResult(false, "denied", "", "not-allowed", "Your microphone (" + mic.Name + ") is muted in Windows Sound Settings.", 0, mic.Name, mic.Volume);
                return 0;
            }

            const int sampleRate = 16000;
            const int frameBytes = 3200; // 100 ms of 16kHz 16-bit mono PCM

            IAudioClient audioClient = null;
            IAudioCaptureClient captureClient = null;
            IntPtr pFmt = IntPtr.Zero;

            try
            {
                var iidClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
                object oClient;
                int actHr = mic.Device.Activate(ref iidClient, CLSCTX_ALL, IntPtr.Zero, out oClient);
                if (actHr == E_ACCESSDENIED)
                {
                    EmitResult(false, "denied", "", "not-allowed", "Microphone permission was denied by Windows.", 0, mic.Name, mic.Volume);
                    return 0;
                }
                if (actHr != 0 || oClient == null)
                {
                    EmitResult(false, "error", "", "audio-capture", "Unable to activate microphone client (0x" + actHr.ToString("X8") + ").", 0, mic.Name, mic.Volume);
                    return 0;
                }
                audioClient = (IAudioClient)oClient;

                var fmt = new WAVEFORMATEX
                {
                    wFormatTag = 1,
                    nChannels = 1,
                    nSamplesPerSec = sampleRate,
                    wBitsPerSample = 16,
                    nBlockAlign = 2,
                    nAvgBytesPerSec = sampleRate * 2,
                    cbSize = 0
                };
                pFmt = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WAVEFORMATEX)));
                Marshal.StructureToPtr(fmt, pFmt, false);

                int flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
                int initHr = audioClient.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2000000, 0, pFmt, IntPtr.Zero);
                if (initHr == E_ACCESSDENIED)
                {
                    EmitResult(false, "denied", "", "not-allowed", "Microphone access was denied by Windows Privacy Settings.", 0, mic.Name, mic.Volume);
                    return 0;
                }
                if (initHr != 0)
                {
                    EmitResult(false, "error", "", "audio-capture", "Unable to initialize WASAPI microphone stream (0x" + initHr.ToString("X8") + ").", 0, mic.Name, mic.Volume);
                    return 0;
                }

                var iidCap = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
                object oCap;
                int svcHr = audioClient.GetService(ref iidCap, out oCap);
                if (svcHr != 0 || oCap == null)
                {
                    EmitResult(false, "error", "", "audio-capture", "Unable to acquire WASAPI capture service (0x" + svcHr.ToString("X8") + ").", 0, mic.Name, mic.Volume);
                    return 0;
                }
                captureClient = (IAudioCaptureClient)oCap;

                int commandState = 0; // 0 = running, 1 = finish requested, 2 = cancel requested
                var stdinThread = new Thread(() =>
                {
                    try
                    {
                        string line;
                        while ((line = Console.In.ReadLine()) != null)
                        {
                            string cmd = line.Trim().ToLowerInvariant();
                            if (cmd == "finish" || cmd == "stop")
                            {
                                Interlocked.CompareExchange(ref commandState, 1, 0);
                                break;
                            }
                            if (cmd == "cancel" || cmd == "abort")
                            {
                                Interlocked.Exchange(ref commandState, 2);
                                break;
                            }
                        }
                    }
                    catch { }
                });
                stdinThread.IsBackground = true;
                stdinThread.Start();

                int startHr = audioClient.Start();
                if (startHr != 0)
                {
                    EmitResult(false, "error", "", "audio-capture", "Unable to start WASAPI capture (0x" + startHr.ToString("X8") + ").", 0, mic.Name, mic.Volume);
                    return 0;
                }

                WriteLineJson("{\"type\":\"phase\",\"phase\":\"listening\"}");

                var preRoll = new Queue<byte[]>(6); // 600ms pre-roll before trigger
                var recordedFrames = new List<byte[]>(300);
                var packetStaging = new byte[frameBytes];
                int stagingOffset = 0;

                double baselineSum = 0;
                int baselineCount = 0;
                double baselineRms = 350.0;
                double speechPeakRms = 0.0;
                bool speechStarted = false;
                int consecutiveSpeech = 0;
                int consecutiveSilence = 0;
                int resumeSpeechFrames = 0;
                int lastActiveSpeechIndex = 0;
                int maxAudioLevel = 0;
                int lastSentLevel = -1;
                long lastSentTicks = 0;
                int nextPartialFrameCount = 26; // First live partial snapshot after 2.6s of captured speech
                int partialSeq = 0;

                DateTime startTime = DateTime.UtcNow;
                DateTime noSpeechDeadline = startTime.AddSeconds(12);
                DateTime hardDeadline = startTime.AddSeconds(30);
                bool done = false;

                while (!done)
                {
                    Thread.Sleep(25);
                    DateTime now = DateTime.UtcNow;
                    int cmd = Interlocked.CompareExchange(ref commandState, 0, 0);
                    if (cmd == 2)
                    {
                        EmitResult(false, "aborted", "", "aborted", "", maxAudioLevel, mic.Name, mic.Volume);
                        return 0;
                    }

                    uint pktFrames = 0;
                    while (captureClient.GetNextPacketSize(out pktFrames) == 0 && pktFrames > 0)
                    {
                        IntPtr pData;
                        uint numFrames;
                        uint bFlags;
                        ulong devPos, qpcPos;
                        int getHr = captureClient.GetBuffer(out pData, out numFrames, out bFlags, out devPos, out qpcPos);
                        if (getHr != 0) break;

                        int packetBytes = (int)numFrames * 2;
                        byte[] rawPacket = new byte[packetBytes];
                        if ((bFlags & AUDCLNT_BUFFERFLAGS_SILENT) == 0 && packetBytes > 0)
                        {
                            Marshal.Copy(pData, rawPacket, 0, packetBytes);
                        }
                        captureClient.ReleaseBuffer(numFrames);

                        int readOffset = 0;
                        while (readOffset < packetBytes)
                        {
                            int copyLen = Math.Min(frameBytes - stagingOffset, packetBytes - readOffset);
                            Buffer.BlockCopy(rawPacket, readOffset, packetStaging, stagingOffset, copyLen);
                            stagingOffset += copyLen;
                            readOffset += copyLen;

                            if (stagingOffset < frameBytes)
                            {
                                continue;
                            }

                            byte[] chunk = packetStaging;
                            packetStaging = new byte[frameBytes];
                            stagingOffset = 0;

                            int samples = frameBytes / 2;
                            short maxAbs = 0;
                            double sumSq = 0;
                            for (int sIdx = 0; sIdx < samples; sIdx++)
                            {
                                short sample = (short)(chunk[sIdx * 2] | (chunk[sIdx * 2 + 1] << 8));
                                short absS = sample == short.MinValue ? short.MaxValue : Math.Abs(sample);
                                if (absS > maxAbs) maxAbs = absS;
                                sumSq += (double)sample * sample;
                            }
                            double rms = Math.Sqrt(sumSq / samples);
                            int level = Math.Max(0, Math.Min(100, (int)Math.Round(maxAbs * 100.0 / 32767.0)));
                            if (level > maxAudioLevel) maxAudioLevel = level;

                            long nowTicks = now.Ticks;
                            if (level != lastSentLevel && (nowTicks - lastSentTicks) > 1200000)
                            {
                                lastSentLevel = level;
                                lastSentTicks = nowTicks;
                                WriteLineJson("{\"type\":\"audio\",\"level\":" + level + "}");
                            }

                            if (baselineCount < 3)
                            {
                                baselineSum += Math.Min(rms, 2000.0);
                                baselineCount++;
                                baselineRms = Math.Max(160.0, baselineSum / baselineCount);
                                preRoll.Enqueue(chunk);
                                if (preRoll.Count > 6) preRoll.Dequeue();
                                continue;
                            }

                            double speechThreshold = Math.Max(baselineRms * 2.2, 560.0);
                            double strongSpeechThreshold = Math.Max(baselineRms * 3.1, 1050.0);

                            if (!speechStarted)
                            {
                                if (rms >= strongSpeechThreshold)
                                {
                                    consecutiveSpeech = 2;
                                    speechPeakRms = Math.Max(speechPeakRms, rms);
                                }
                                else if (rms >= speechThreshold)
                                {
                                    consecutiveSpeech++;
                                    speechPeakRms = Math.Max(speechPeakRms, rms);
                                }
                                else
                                {
                                    consecutiveSpeech = 0;
                                    baselineRms = baselineRms * 0.88 + Math.Min(rms, 2200.0) * 0.12;
                                }

                                preRoll.Enqueue(chunk);
                                if (preRoll.Count > 6) preRoll.Dequeue();

                                if (consecutiveSpeech >= 2)
                                {
                                    speechStarted = true;
                                    consecutiveSilence = 0;
                                    resumeSpeechFrames = 0;
                                    while (preRoll.Count > 0)
                                    {
                                        recordedFrames.Add(preRoll.Dequeue());
                                    }
                                    lastActiveSpeechIndex = recordedFrames.Count - 1;
                                    WriteLineJson("{\"type\":\"interim\",\"text\":\"Listening to your speech...\"}");
                                }
                            }
                            else
                            {
                                recordedFrames.Add(chunk);
                                if (rms > speechPeakRms) speechPeakRms = rms;
                                else speechPeakRms = Math.Max(baselineRms * 2.5, speechPeakRms * 0.997);

                                double endSilenceThreshold = Math.Max(Math.Max(baselineRms * 1.70, Math.Min(speechPeakRms * 0.15, 1600.0)), 500.0);
                                double resumeSpeechThreshold = Math.Max(endSilenceThreshold * 1.35, speechThreshold);
                                double resumeStrongThreshold = Math.Max(baselineRms * 3.2, Math.Max(Math.Min(speechPeakRms * 0.30, 3000.0), 1400.0));

                                if (rms < endSilenceThreshold)
                                {
                                    consecutiveSilence++;
                                    resumeSpeechFrames = 0;
                                    // Track gentle ambient drift only when clearly quiet
                                    baselineRms = baselineRms * 0.96 + Math.Min(rms, 1500.0) * 0.04;
                                }
                                else
                                {
                                    if (rms >= resumeStrongThreshold || rms >= resumeSpeechThreshold)
                                    {
                                        resumeSpeechFrames++;
                                    }
                                    if (rms >= resumeStrongThreshold || resumeSpeechFrames >= 2)
                                    {
                                        consecutiveSilence = 0;
                                        lastActiveSpeechIndex = recordedFrames.Count - 1;
                                    }
                                    else
                                    {
                                        consecutiveSilence++;
                                    }
                                }

                                if (!string.IsNullOrEmpty(partialWavPath) && partialSeq < 3 && recordedFrames.Count >= nextPartialFrameCount && consecutiveSilence < 4)
                                {
                                    partialSeq++;
                                    nextPartialFrameCount += 32; // Subsequent snapshots every ~3.2s for long speech
                                    string snapPath = partialWavPath + "." + partialSeq + ".wav";
                                    try
                                    {
                                        WritePcmWavFile(snapPath, recordedFrames, recordedFrames.Count, sampleRate);
                                        int snapMs = recordedFrames.Count * 100;
                                        WriteLineJson("{\"type\":\"partial_wav\",\"wavPath\":\"" + JsonEscape(snapPath) + "\",\"durationMs\":" + snapMs + "}");
                                    }
                                    catch { }
                                }

                                if (consecutiveSilence >= 24) // 2.4s natural pause end tolerance
                                {
                                    done = true;
                                    break;
                                }
                            }
                        }
                        if (done) break;
                    }

                    cmd = Interlocked.CompareExchange(ref commandState, 0, 0);
                    if (cmd == 2)
                    {
                        EmitResult(false, "aborted", "", "aborted", "", maxAudioLevel, mic.Name, mic.Volume);
                        return 0;
                    }
                    if (cmd == 1 || (!speechStarted && now >= noSpeechDeadline) || now >= hardDeadline)
                    {
                        done = true;
                    }
                }

                try { audioClient.Stop(); } catch { }

                if (!speechStarted || recordedFrames.Count == 0)
                {
                    if (maxAudioLevel == 0)
                    {
                        EmitResult(false, "error", "", "audio-capture", "No microphone audio signal reached " + mic.Name + ". Check Sound input settings or mute switch.", 0, mic.Name, mic.Volume);
                    }
                    else
                    {
                        string lowGainHint = (mic.Volume >= 0 && mic.Volume < 55 && maxAudioLevel < 15)
                            ? " Your microphone volume is low (" + mic.Volume + "%)."
                            : "";
                        EmitResult(false, "no_speech", "", "no-speech", "No clear speech was detected." + lowGainHint + " Speak clearly closer to the mic and try again.", maxAudioLevel, mic.Name, mic.Volume);
                    }
                    return 0;
                }

                // Keep up to 800ms trailing padding after last spoken frame so soft endings are never trimmed
                int trimLimit = Math.Min(recordedFrames.Count, lastActiveSpeechIndex + 9);
                if (trimLimit < 4) trimLimit = recordedFrames.Count;

                WritePcmWavFile(outWavPath, recordedFrames, trimLimit, sampleRate);
                int durationMs = trimLimit * 100;
                WriteLineJson("{\"type\":\"phase\",\"phase\":\"processing\"}");
                WriteLineJson(
                    "{\"type\":\"captured\",\"ok\":true,\"wavPath\":\"" + JsonEscape(outWavPath) +
                    "\",\"durationMs\":" + durationMs +
                    ",\"maxAudioLevel\":" + maxAudioLevel +
                    ",\"micName\":\"" + JsonEscape(mic.Name) +
                    "\",\"micVolume\":" + mic.Volume + "}"
                );
                return 0;
            }
            catch (UnauthorizedAccessException)
            {
                EmitResult(false, "denied", "", "not-allowed", "Microphone permission was denied by Windows.", 0, mic.Name, mic.Volume);
                return 0;
            }
            catch (Exception ex)
            {
                EmitResult(false, "error", "", "audio-capture", "Windows audio capture failed: " + ex.Message, 0, mic.Name, mic.Volume);
                return 0;
            }
            finally
            {
                if (pFmt != IntPtr.Zero) Marshal.FreeHGlobal(pFmt);
                if (captureClient != null) { try { Marshal.ReleaseComObject(captureClient); } catch { } }
                if (audioClient != null) { try { Marshal.ReleaseComObject(audioClient); } catch { } }
            }
        }
    }

    private static int StreamWakePcm()
    {
        using (var mic = MicHandle.TryOpen())
        {
            if (mic.PermissionDenied)
            {
                WriteLineJson("{\"type\":\"wake_error\",\"errorCode\":\"not-allowed\",\"message\":\"Microphone permission denied by Windows.\"}");
                return 2;
            }
            if (!mic.Available)
            {
                WriteLineJson("{\"type\":\"wake_error\",\"errorCode\":\"audio-capture\",\"message\":\"No active microphone detected.\"}");
                return 2;
            }

            const int sampleRate = 16000;
            WAVEFORMATEX fmt = new WAVEFORMATEX
            {
                wFormatTag = 1,
                nChannels = 1,
                nSamplesPerSec = sampleRate,
                wBitsPerSample = 16,
                nBlockAlign = 2,
                nAvgBytesPerSec = sampleRate * 2,
                cbSize = 0
            };

            IntPtr fmtPtr = Marshal.AllocCoTaskMem(Marshal.SizeOf(typeof(WAVEFORMATEX)));
            IAudioClient audioClient = null;
            IAudioCaptureClient captureClient = null;
            try
            {
                Marshal.StructureToPtr(fmt, fmtPtr, false);
                Guid iidClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
                object clientObj;
                int hrAct = mic.Device.Activate(ref iidClient, CLSCTX_ALL, IntPtr.Zero, out clientObj);
                if (hrAct != 0 || clientObj == null)
                {
                    WriteLineJson("{\"type\":\"wake_error\",\"errorCode\":\"audio-capture\",\"message\":\"Unable to activate WASAPI audio client.\"}");
                    return 2;
                }
                audioClient = (IAudioClient)clientObj;
                int flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
                int hrInit = audioClient.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2000000, 0, fmtPtr, IntPtr.Zero);
                if (hrInit != 0)
                {
                    WriteLineJson("{\"type\":\"wake_error\",\"errorCode\":\"audio-capture\",\"message\":\"Unable to initialize 16kHz WASAPI stream.\"}");
                    return 2;
                }
                Guid iidCapture = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
                object capObj;
                audioClient.GetService(ref iidCapture, out capObj);
                captureClient = (IAudioCaptureClient)capObj;
                audioClient.Start();
                Console.Error.WriteLine("{\"type\":\"wake_mic\",\"ok\":true,\"device\":\"" + JsonEscape(mic.Name) + "\",\"sampleRate\":16000}");
                Console.Error.Flush();

                var stdout = Console.OpenStandardOutput();
                bool stopRequested = false;
                var stopThread = new Thread(() =>
                {
                    try
                    {
                        string line;
                        while ((line = Console.In.ReadLine()) != null)
                        {
                            if (line.Trim().Equals("stop", StringComparison.OrdinalIgnoreCase))
                            {
                                stopRequested = true;
                                break;
                            }
                        }
                        stopRequested = true;
                    }
                    catch
                    {
                        stopRequested = true;
                    }
                }) { IsBackground = true };
                stopThread.Start();

                while (!stopRequested)
                {
                    uint packetSize = 0;
                    captureClient.GetNextPacketSize(out packetSize);
                    while (packetSize > 0 && !stopRequested)
                    {
                        IntPtr dataPtr;
                        uint framesRead;
                        uint bufFlags;
                        ulong devPos;
                        ulong qpcPos;
                        int hrGet = captureClient.GetBuffer(out dataPtr, out framesRead, out bufFlags, out devPos, out qpcPos);
                        if (hrGet != 0) break;
                        int byteCount = (int)framesRead * 2;
                        if (byteCount > 0)
                        {
                            byte[] chunk = new byte[byteCount];
                            if ((bufFlags & AUDCLNT_BUFFERFLAGS_SILENT) == 0)
                            {
                                Marshal.Copy(dataPtr, chunk, 0, byteCount);
                            }
                            stdout.Write(chunk, 0, byteCount);
                            stdout.Flush();
                        }
                        captureClient.ReleaseBuffer(framesRead);
                        captureClient.GetNextPacketSize(out packetSize);
                    }
                    Thread.Sleep(25);
                }
                return 0;
            }
            finally
            {
                if (audioClient != null)
                {
                    try { audioClient.Stop(); } catch { }
                    Marshal.ReleaseComObject(audioClient);
                }
                if (captureClient != null) Marshal.ReleaseComObject(captureClient);
                Marshal.FreeCoTaskMem(fmtPtr);
            }
        }
    }

    public static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        string modeArg = args.Length > 0 ? (args[0] ?? "").Trim() : "--check-mic";

        if (modeArg.Equals("--wake-stream", StringComparison.OrdinalIgnoreCase))
        {
            return StreamWakePcm();
        }

        if (modeArg.Equals("--capture-wav", StringComparison.OrdinalIgnoreCase))
        {
            string outWav = args.Length > 1 ? (args[1] ?? "").Trim() : Path.Combine(Path.GetTempPath(), "astrix-speech.wav");
            string partialPrefix = args.Length > 2 ? (args[2] ?? "").Trim() : "";
            return CaptureWasapiVadWav(outWav, partialPrefix);
        }

        if (modeArg.Equals("--check-mic", StringComparison.OrdinalIgnoreCase))
        {
            using (var mic = MicHandle.TryOpen())
            {
                WriteLineJson(
                    "{\"ok\":" + (mic.Available && !mic.PermissionDenied ? "true" : "false") +
                    ",\"available\":" + (mic.Available ? "true" : "false") +
                    ",\"permissionDenied\":" + (mic.PermissionDenied ? "true" : "false") +
                    ",\"name\":\"" + JsonEscape(mic.Name) +
                    "\",\"volume\":" + mic.Volume +
                    ",\"muted\":" + (mic.Muted ? "true" : "false") + "}"
                );
            }
            return 0;
        }

        if (modeArg.Equals("--boost-mic", StringComparison.OrdinalIgnoreCase))
        {
            int target = 85;
            if (args.Length > 1) int.TryParse(args[1], out target);
            using (var mic = MicHandle.TryOpen())
            {
                bool ok = mic.Available && !mic.PermissionDenied && mic.SetVolumeAndUnmute(target);
                WriteLineJson(
                    "{\"ok\":" + (ok ? "true" : "false") +
                    ",\"available\":" + (mic.Available ? "true" : "false") +
                    ",\"permissionDenied\":" + (mic.PermissionDenied ? "true" : "false") +
                    ",\"name\":\"" + JsonEscape(mic.Name) +
                    "\",\"volume\":" + mic.Volume +
                    ",\"muted\":" + (mic.Muted ? "true" : "false") + "}"
                );
            }
            return 0;
        }

        WriteLineJson("{\"type\":\"result\",\"ok\":false,\"status\":\"error\",\"transcript\":\"\",\"errorCode\":\"invalid_mode\",\"message\":\"Unsupported helper mode.\"}");
        return 0;
    }
}
