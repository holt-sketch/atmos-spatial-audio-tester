#include "wasapi_backend.h"

#include <algorithm>
#include <cmath>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <avrt.h>
#include <functiondiscoverykeys_devpkey.h>
#include <ksmedia.h>

namespace {

std::wstring utf8ToWide(const std::string& s) {
  if (s.empty()) return L"";
  int needed = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, nullptr, 0);
  if (needed <= 1) return L"";
  std::wstring out(static_cast<size_t>(needed - 1), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, out.data(), needed);
  return out;
}

std::string wideToUtf8(const wchar_t* wstr) {
  if (!wstr) return "";
  int needed = WideCharToMultiByte(CP_UTF8, 0, wstr, -1, nullptr, 0, nullptr, nullptr);
  if (needed <= 1) return "";
  std::string out(static_cast<size_t>(needed - 1), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wstr, -1, out.data(), needed, nullptr, nullptr);
  return out;
}

constexpr DWORD kMask714 =
    SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT | SPEAKER_FRONT_CENTER |
    SPEAKER_LOW_FREQUENCY | SPEAKER_BACK_LEFT | SPEAKER_BACK_RIGHT |
    SPEAKER_SIDE_LEFT | SPEAKER_SIDE_RIGHT |
    SPEAKER_TOP_FRONT_LEFT | SPEAKER_TOP_FRONT_RIGHT |
    SPEAKER_TOP_BACK_LEFT | SPEAKER_TOP_BACK_RIGHT;

constexpr DWORD kMask71 =
    SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT | SPEAKER_FRONT_CENTER |
    SPEAKER_LOW_FREQUENCY | SPEAKER_BACK_LEFT | SPEAKER_BACK_RIGHT |
    SPEAKER_SIDE_LEFT | SPEAKER_SIDE_RIGHT;

WAVEFORMATEXTENSIBLE makeExtFormat(WORD ch, DWORD sr, WORD bits, bool isFloat, DWORD mask) {
  WAVEFORMATEXTENSIBLE fmt{};
  fmt.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
  fmt.Format.nChannels = ch;
  fmt.Format.nSamplesPerSec = sr;
  fmt.Format.wBitsPerSample = bits;
  fmt.Format.nBlockAlign = static_cast<WORD>(ch * (bits / 8));
  fmt.Format.nAvgBytesPerSec = sr * fmt.Format.nBlockAlign;
  fmt.Format.cbSize = sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX);
  fmt.Samples.wValidBitsPerSample = bits;
  fmt.dwChannelMask = mask;
  fmt.SubFormat = isFloat ? KSDATAFORMAT_SUBTYPE_IEEE_FLOAT : KSDATAFORMAT_SUBTYPE_PCM;
  return fmt;
}

} // namespace
#endif

namespace atmos {

WasapiBackend::WasapiBackend(bool exclusiveMode) : exclusive_(exclusiveMode) {}

WasapiBackend::~WasapiBackend() {
  close();
}

StreamOpenResult WasapiBackend::open(const std::string& deviceId, PcmRingBuffer* ring) {
  close();
  StreamOpenResult res;
  res.backend = exclusive_ ? "wasapi-exclusive" : "wasapi-shared";
  ring_ = ring;

#ifndef _WIN32
  res.ok = false;
  res.error = "WASAPI is only available on Windows.";
  return res;
#else
  IMMDeviceEnumerator* enumerator = nullptr;
  HRESULT hr = CoCreateInstance(
      __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
      __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
  if (FAILED(hr) || !enumerator) {
    res.error = "Failed to create MMDeviceEnumerator.";
    return res;
  }

  IMMDevice* dev = nullptr;
  if (deviceId.empty() || deviceId == "default") {
    hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &dev);
  } else {
    std::wstring wid = utf8ToWide(deviceId);
    hr = enumerator->GetDevice(wid.c_str(), &dev);
  }
  enumerator->Release();

  if (FAILED(hr) || !dev) {
    res.error = "Selected audio device is unavailable or disconnected.";
    return res;
  }

  LPWSTR actualId = nullptr;
  if (SUCCEEDED(dev->GetId(&actualId)) && actualId) {
    res.deviceId = wideToUtf8(actualId);
    CoTaskMemFree(actualId);
  }
  IPropertyStore* props = nullptr;
  if (SUCCEEDED(dev->OpenPropertyStore(STGM_READ, &props)) && props) {
    PROPVARIANT pv;
    PropVariantInit(&pv);
    if (SUCCEEDED(props->GetValue(PKEY_Device_FriendlyName, &pv)) && pv.vt == VT_LPWSTR) {
      res.deviceName = wideToUtf8(pv.pwszVal);
    }
    PropVariantClear(&pv);
    props->Release();
  }

  IAudioClient* client = nullptr;
  hr = dev->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client));
  dev->Release();
  if (FAILED(hr) || !client) {
    res.error = "Failed to activate IAudioClient on device.";
    return res;
  }

  WAVEFORMATEX* chosenFmt = nullptr;
  WAVEFORMATEXTENSIBLE exclusiveCandidate{};
  bool freeChosen = false;

  if (!exclusive_) {
    hr = client->GetMixFormat(&chosenFmt);
    if (FAILED(hr) || !chosenFmt) {
      client->Release();
      res.error = "Failed to query WASAPI shared mix format.";
      return res;
    }
    freeChosen = true;
  } else {
    // Probe 12ch (7.1.4) first, then 8ch (7.1), across float32 / int32 / int16
    const struct ProbeSpec { WORD ch; DWORD mask; WORD bits; bool flt; } probes[] = {
      { 12, kMask714, 32, true  },
      { 12, kMask714, 32, false },
      { 12, kMask714, 16, false },
      {  8, kMask71,  32, true  },
      {  8, kMask71,  32, false },
      {  8, kMask71,  16, false }
    };
    bool found = false;
    for (const auto& p : probes) {
      auto cand = makeExtFormat(p.ch, 48000, p.bits, p.flt, p.mask);
      if (SUCCEEDED(client->IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE,
                                              reinterpret_cast<WAVEFORMATEX*>(&cand), nullptr))) {
        exclusiveCandidate = cand;
        chosenFmt = reinterpret_cast<WAVEFORMATEX*>(&exclusiveCandidate);
        found = true;
        break;
      }
    }
    if (!found) {
      client->Release();
      res.error = "Device does not support 12-channel or 8-channel WASAPI Exclusive PCM at 48 kHz. "
                  "For HDMI AV receivers, use Windows Spatial Sound.";
      return res;
    }
  }

  channels_ = chosenFmt->nChannels;
  sampleRate_ = static_cast<int>(chosenFmt->nSamplesPerSec);
  bitsPerSample_ = chosenFmt->wBitsPerSample;
  if (chosenFmt->wFormatTag == WAVE_FORMAT_EXTENSIBLE && chosenFmt->cbSize >= 22) {
    auto* ext = reinterpret_cast<WAVEFORMATEXTENSIBLE*>(chosenFmt);
    res.channelMask = ext->dwChannelMask;
    isFloat_ = (ext->SubFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT);
  } else {
    isFloat_ = (chosenFmt->wFormatTag == WAVE_FORMAT_IEEE_FLOAT);
  }

  REFERENCE_TIME hnsDefault = 0, hnsMin = 0;
  client->GetDevicePeriod(&hnsDefault, &hnsMin);
  REFERENCE_TIME bufDur = exclusive_ ? hnsDefault : 200000; // 20 ms shared

  DWORD flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK;
  hr = client->Initialize(
      exclusive_ ? AUDCLNT_SHAREMODE_EXCLUSIVE : AUDCLNT_SHAREMODE_SHARED,
      flags, bufDur, exclusive_ ? bufDur : 0, chosenFmt, nullptr);

  if (freeChosen) CoTaskMemFree(chosenFmt);

  if (FAILED(hr)) {
    client->Release();
    res.error = exclusive_
        ? "WASAPI Exclusive open failed (device may be in use by another app or format rejected)."
        : "WASAPI Shared open failed.";
    return res;
  }

  HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  if (!ev || FAILED(client->SetEventHandle(ev))) {
    if (ev) CloseHandle(ev);
    client->Release();
    res.error = "Failed to configure WASAPI event handle.";
    return res;
  }

  IAudioRenderClient* renderClient = nullptr;
  hr = client->GetService(__uuidof(IAudioRenderClient), reinterpret_cast<void**>(&renderClient));
  if (FAILED(hr) || !renderClient) {
    CloseHandle(ev);
    client->Release();
    res.error = "Failed to obtain IAudioRenderClient.";
    return res;
  }

  UINT32 bufFrames = 0;
  client->GetBufferSize(&bufFrames);
  bufferFrameCount_ = bufFrames;

  audioClient_ = client;
  renderClient_ = renderClient;
  eventHandle_ = ev;

  hr = client->Start();
  if (FAILED(hr)) {
    close();
    res.error = "Failed to start WASAPI audio stream.";
    return res;
  }

  running_.store(true);
  renderThread_ = std::thread(&WasapiBackend::renderLoop, this);

  res.ok = true;
  res.channels = channels_;
  res.sampleRate = sampleRate_;
  return res;
#endif
}

void WasapiBackend::close() {
  running_.store(false);
#ifdef _WIN32
  if (eventHandle_) {
    SetEvent(static_cast<HANDLE>(eventHandle_));
  }
  if (renderThread_.joinable()) {
    renderThread_.join();
  }
  if (audioClient_) {
    auto* client = static_cast<IAudioClient*>(audioClient_);
    client->Stop();
    client->Release();
    audioClient_ = nullptr;
  }
  if (renderClient_) {
    static_cast<IAudioRenderClient*>(renderClient_)->Release();
    renderClient_ = nullptr;
  }
  if (eventHandle_) {
    CloseHandle(static_cast<HANDLE>(eventHandle_));
    eventHandle_ = nullptr;
  }
#endif
}

#ifdef _WIN32
void WasapiBackend::renderLoop() {
  DWORD taskIdx = 0;
  HANDLE mmcss = AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIdx);

  auto* client = static_cast<IAudioClient*>(audioClient_);
  auto* render = static_cast<IAudioRenderClient*>(renderClient_);
  HANDLE ev = static_cast<HANDLE>(eventHandle_);

  std::vector<float> tmp;
  while (running_.load()) {
    DWORD wait = WaitForSingleObject(ev, 100);
    if (!running_.load()) break;
    if (wait != WAIT_OBJECT_0) continue;

    UINT32 framesToWrite = bufferFrameCount_;
    if (!exclusive_) {
      UINT32 padding = 0;
      if (FAILED(client->GetCurrentPadding(&padding))) break;
      framesToWrite = (padding < bufferFrameCount_) ? (bufferFrameCount_ - padding) : 0;
    }
    if (framesToWrite == 0) continue;

    BYTE* dst = nullptr;
    if (FAILED(render->GetBuffer(framesToWrite, &dst)) || !dst) continue;

    const size_t totalSamples = static_cast<size_t>(framesToWrite) * static_cast<size_t>(channels_);
    tmp.resize(totalSamples);
    if (ring_) {
      ring_->pop(tmp.data(), totalSamples);
    } else {
      std::fill(tmp.begin(), tmp.end(), 0.0f);
    }

    if (isFloat_ && bitsPerSample_ == 32) {
      std::memcpy(dst, tmp.data(), totalSamples * sizeof(float));
    } else if (!isFloat_ && bitsPerSample_ == 16) {
      auto* out16 = reinterpret_cast<int16_t*>(dst);
      for (size_t i = 0; i < totalSamples; ++i) {
        float s = std::max(-1.0f, std::min(1.0f, tmp[i]));
        out16[i] = static_cast<int16_t>(std::lrintf(s * 32767.0f));
      }
    } else if (!isFloat_ && bitsPerSample_ == 32) {
      auto* out32 = reinterpret_cast<int32_t*>(dst);
      for (size_t i = 0; i < totalSamples; ++i) {
        float s = std::max(-1.0f, std::min(1.0f, tmp[i]));
        out32[i] = static_cast<int32_t>(s * 2147483647.0f);
      }
    }

    render->ReleaseBuffer(framesToWrite, 0);
  }

  if (mmcss) AvRevertMmThreadCharacteristics(mmcss);
}
#endif

} // namespace atmos
