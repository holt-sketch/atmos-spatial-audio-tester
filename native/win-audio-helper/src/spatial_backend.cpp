#include "spatial_backend.h"

#include <cstring>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <spatialaudioclient.h>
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

// 12 static bed objects in canonical Windows channel-mask order:
// 0: FL, 1: FR, 2: FC, 3: LFE, 4: BL (SBL), 5: BR (SBR), 6: SL, 7: SR, 8: TFL, 9: TFR, 10: TBL (TRL), 11: TBR (TRR)
constexpr AudioObjectType kStaticBed12[12] = {
  AudioObjectType_FrontLeft,
  AudioObjectType_FrontRight,
  AudioObjectType_FrontCenter,
  AudioObjectType_LowFrequency,
  AudioObjectType_BackLeft,
  AudioObjectType_BackRight,
  AudioObjectType_SideLeft,
  AudioObjectType_SideRight,
  AudioObjectType_TopFrontLeft,
  AudioObjectType_TopFrontRight,
  AudioObjectType_TopBackLeft,
  AudioObjectType_TopBackRight
};

constexpr AudioObjectType kStaticMask12 = static_cast<AudioObjectType>(
  AudioObjectType_FrontLeft |
  AudioObjectType_FrontRight |
  AudioObjectType_FrontCenter |
  AudioObjectType_LowFrequency |
  AudioObjectType_BackLeft |
  AudioObjectType_BackRight |
  AudioObjectType_SideLeft |
  AudioObjectType_SideRight |
  AudioObjectType_TopFrontLeft |
  AudioObjectType_TopFrontRight |
  AudioObjectType_TopBackLeft |
  AudioObjectType_TopBackRight
);

constexpr uint32_t kHeightMask =
  AudioObjectType_TopFrontLeft |
  AudioObjectType_TopFrontRight |
  AudioObjectType_TopBackLeft |
  AudioObjectType_TopBackRight;

} // namespace
#endif

namespace atmos {

SpatialSoundBackend::~SpatialSoundBackend() {
  close();
}

StreamOpenResult SpatialSoundBackend::open(const std::string& deviceId, PcmRingBuffer* ring) {
  close();
  StreamOpenResult res;
  res.backend = "windows-spatial-sound";
  ring_ = ring;

#ifndef _WIN32
  res.ok = false;
  res.error = "Windows Spatial Sound (ISpatialAudioClient) is only available on Windows 10/11.";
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

  // 1. Activate ISpatialAudioClient
  ISpatialAudioClient* spatialClient = nullptr;
  hr = dev->Activate(__uuidof(ISpatialAudioClient), CLSCTX_ALL, nullptr,
                     reinterpret_cast<void**>(&spatialClient));
  dev->Release();
  if (FAILED(hr) || !spatialClient) {
    res.error = "Failed to activate ISpatialAudioClient on this endpoint.";
    return res;
  }

  // Verify stream availability
  hr = spatialClient->IsSpatialAudioStreamAvailable(
      __uuidof(ISpatialAudioObjectRenderStream), nullptr);
  if (FAILED(hr)) {
    spatialClient->Release();
    res.error = "Windows Spatial Sound is disabled on this device. Open Windows Settings > "
                "System > Sound > Device > Spatial audio and enable 'Dolby Atmos for home theater'.";
    return res;
  }

  // Query native static object bed & dynamic object count
  AudioObjectType nativeMask = AudioObjectType_None;
  spatialClient->GetNativeStaticObjectTypeMask(&nativeMask);
  UINT32 maxDyn = 0;
  spatialClient->GetMaxDynamicObjectCount(&maxDyn);

  // 2. Pick supported float mono object format (preferring 48 kHz IEEE float mono)
  IAudioFormatEnumerator* fmtEnum = nullptr;
  hr = spatialClient->GetSupportedAudioObjectFormatEnumerator(&fmtEnum);
  if (FAILED(hr) || !fmtEnum) {
    spatialClient->Release();
    res.error = "Failed to enumerate supported Spatial Audio object formats.";
    return res;
  }

  UINT32 fmtCount = 0;
  fmtEnum->GetCount(&fmtCount);
  WAVEFORMATEX* chosenFmt = nullptr;
  for (UINT32 i = 0; i < fmtCount; ++i) {
    WAVEFORMATEX* candidate = nullptr;
    if (SUCCEEDED(fmtEnum->GetFormat(i, &candidate)) && candidate) {
      bool isFloat = (candidate->wFormatTag == WAVE_FORMAT_IEEE_FLOAT);
      if (candidate->wFormatTag == WAVE_FORMAT_EXTENSIBLE && candidate->cbSize >= 22) {
        auto* ext = reinterpret_cast<WAVEFORMATEXTENSIBLE*>(candidate);
        isFloat = (ext->SubFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT);
      }
      if (isFloat && candidate->nChannels == 1) {
        chosenFmt = candidate;
        if (candidate->nSamplesPerSec == 48000) break;
      }
    }
  }
  if (!chosenFmt && fmtCount > 0) {
    fmtEnum->GetFormat(0, &chosenFmt);
  }
  if (!chosenFmt) {
    fmtEnum->Release();
    spatialClient->Release();
    res.error = "No compatible Spatial Audio object format found.";
    return res;
  }

  sampleRate_ = static_cast<int>(chosenFmt->nSamplesPerSec);

  HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  if (!ev) {
    fmtEnum->Release();
    spatialClient->Release();
    res.error = "Failed to create Spatial Audio event handle.";
    return res;
  }

  // 3. Activate stream with 12 static bed objects and 0 dynamic objects
  SpatialAudioObjectRenderStreamActivationParams streamParams{};
  streamParams.ObjectFormat = chosenFmt;
  streamParams.StaticObjectTypeMask = kStaticMask12;
  streamParams.MinDynamicObjectCount = 0;
  streamParams.MaxDynamicObjectCount = 0;
  streamParams.Category = AudioCategory_Movie;
  streamParams.EventHandle = ev;
  streamParams.NotifyObject = nullptr;

  PROPVARIANT pvParams;
  PropVariantInit(&pvParams);
  pvParams.vt = VT_BLOB;
  pvParams.blob.cbSize = sizeof(streamParams);
  pvParams.blob.pBlobData = reinterpret_cast<BYTE*>(&streamParams);

  ISpatialAudioObjectRenderStream* stream = nullptr;
  hr = spatialClient->ActivateSpatialAudioStream(
      &pvParams, __uuidof(ISpatialAudioObjectRenderStream), reinterpret_cast<void**>(&stream));
  fmtEnum->Release();

  if (FAILED(hr) || !stream) {
    CloseHandle(ev);
    spatialClient->Release();
    res.error = "Failed to activate 7.1.4 Spatial Audio render stream. Confirm Dolby Atmos for home theater is active.";
    return res;
  }

  // 4. Activate each of the 12 static bed objects once
  staticObjects_.fill(nullptr);
  for (int i = 0; i < 12; ++i) {
    ISpatialAudioObject* obj = nullptr;
    if (SUCCEEDED(stream->ActivateSpatialAudioObject(kStaticBed12[i], &obj)) && obj) {
      staticObjects_[i] = obj;
    }
  }

  hr = stream->Start();
  if (FAILED(hr)) {
    for (int i = 0; i < 12; ++i) {
      if (staticObjects_[i]) {
        static_cast<ISpatialAudioObject*>(staticObjects_[i])->Release();
        staticObjects_[i] = nullptr;
      }
    }
    stream->Release();
    CloseHandle(ev);
    spatialClient->Release();
    res.error = "Failed to start Windows Spatial Sound stream.";
    return res;
  }

  spatialClient_ = spatialClient;
  renderStream_ = stream;
  eventHandle_ = ev;

  running_.store(true);
  renderThread_ = std::thread(&SpatialSoundBackend::renderLoop, this);

  res.ok = true;
  res.channels = 12;
  res.sampleRate = sampleRate_;
  res.channelMask = static_cast<uint32_t>(kStaticMask12);
  res.spatialAvailable = true;
  res.spatialIncludesHeights = (static_cast<uint32_t>(nativeMask) & kHeightMask) == kHeightMask;
  res.spatialMaxDynamicObjects = maxDyn;
  return res;
#endif
}

void SpatialSoundBackend::close() {
  running_.store(false);
#ifdef _WIN32
  if (eventHandle_) {
    SetEvent(static_cast<HANDLE>(eventHandle_));
  }
  if (renderThread_.joinable()) {
    renderThread_.join();
  }
  for (int i = 0; i < 12; ++i) {
    if (staticObjects_[i]) {
      static_cast<ISpatialAudioObject*>(staticObjects_[i])->Release();
      staticObjects_[i] = nullptr;
    }
  }
  if (renderStream_) {
    auto* stream = static_cast<ISpatialAudioObjectRenderStream*>(renderStream_);
    stream->Stop();
    stream->Release();
    renderStream_ = nullptr;
  }
  if (spatialClient_) {
    static_cast<ISpatialAudioClient*>(spatialClient_)->Release();
    spatialClient_ = nullptr;
  }
  if (eventHandle_) {
    CloseHandle(static_cast<HANDLE>(eventHandle_));
    eventHandle_ = nullptr;
  }
#endif
}

#ifdef _WIN32
void SpatialSoundBackend::renderLoop() {
  DWORD taskIdx = 0;
  HANDLE mmcss = AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIdx);

  auto* stream = static_cast<ISpatialAudioObjectRenderStream*>(renderStream_);
  HANDLE ev = static_cast<HANDLE>(eventHandle_);

  std::vector<float> interleaved;

  while (running_.load()) {
    DWORD wait = WaitForSingleObject(ev, 100);
    if (!running_.load()) break;
    if (wait != WAIT_OBJECT_0) continue;

    UINT32 availableDynamic = 0;
    UINT32 frameCount = 0;
    if (FAILED(stream->BeginUpdatingAudioObjects(&availableDynamic, &frameCount))) {
      continue;
    }

    if (frameCount > 0) {
      const size_t totalSamples = static_cast<size_t>(frameCount) * 12;
      interleaved.resize(totalSamples);
      if (ring_) {
        ring_->pop(interleaved.data(), totalSamples);
      } else {
        std::fill(interleaved.begin(), interleaved.end(), 0.0f);
      }

      // 5. De-interleave each of the 12 bed channels into its static spatial audio object
      for (int ch = 0; ch < 12; ++ch) {
        auto* obj = static_cast<ISpatialAudioObject*>(staticObjects_[ch]);
        if (!obj) continue;

        BYTE* buf = nullptr;
        UINT32 bufBytes = 0;
        if (SUCCEEDED(obj->GetBuffer(&buf, &bufBytes)) && buf) {
          auto* dst = reinterpret_cast<float*>(buf);
          const UINT32 maxFrames = bufBytes / sizeof(float);
          const UINT32 count = (frameCount < maxFrames) ? frameCount : maxFrames;
          for (UINT32 f = 0; f < count; ++f) {
            dst[f] = interleaved[static_cast<size_t>(f) * 12 + static_cast<size_t>(ch)];
          }
        }
      }
    }

    stream->EndUpdatingAudioObjects();
  }

  if (mmcss) AvRevertMmThreadCharacteristics(mmcss);
}
#endif

} // namespace atmos
