#include "device_enum.h"
#include "protocol.h"

#include <sstream>

#ifdef _WIN32
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <spatialaudioclient.h>
#include <functiondiscoverykeys_devpkey.h>
#include <ksmedia.h>
#include <comdef.h>

namespace {

std::string wideToUtf8(const wchar_t* wstr) {
  if (!wstr) return "";
  int needed = WideCharToMultiByte(CP_UTF8, 0, wstr, -1, nullptr, 0, nullptr, nullptr);
  if (needed <= 1) return "";
  std::string out(static_cast<size_t>(needed - 1), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wstr, -1, out.data(), needed, nullptr, nullptr);
  return out;
}

std::string hrToString(HRESULT hr) {
  char buf[64];
  std::snprintf(buf, sizeof(buf), "0x%08lX", static_cast<unsigned long>(hr));
  return std::string(buf);
}

constexpr uint32_t kHeightSpatialMask =
    AudioObjectType_TopFrontLeft |
    AudioObjectType_TopFrontRight |
    AudioObjectType_TopBackLeft |
    AudioObjectType_TopBackRight;

} // namespace
#endif

namespace atmos {

std::vector<std::string> channelMaskToNames(uint32_t mask) {
  struct BitName { uint32_t bit; const char* name; };
  static const BitName kBits[] = {
    { 0x00001, "SPEAKER_FRONT_LEFT" },
    { 0x00002, "SPEAKER_FRONT_RIGHT" },
    { 0x00004, "SPEAKER_FRONT_CENTER" },
    { 0x00008, "SPEAKER_LOW_FREQUENCY" },
    { 0x00010, "SPEAKER_BACK_LEFT" },
    { 0x00020, "SPEAKER_BACK_RIGHT" },
    { 0x00040, "SPEAKER_FRONT_LEFT_OF_CENTER" },
    { 0x00080, "SPEAKER_FRONT_RIGHT_OF_CENTER" },
    { 0x00100, "SPEAKER_BACK_CENTER" },
    { 0x00200, "SPEAKER_SIDE_LEFT" },
    { 0x00400, "SPEAKER_SIDE_RIGHT" },
    { 0x00800, "SPEAKER_TOP_CENTER" },
    { 0x01000, "SPEAKER_TOP_FRONT_LEFT" },
    { 0x02000, "SPEAKER_TOP_FRONT_CENTER" },
    { 0x04000, "SPEAKER_TOP_FRONT_RIGHT" },
    { 0x08000, "SPEAKER_TOP_BACK_LEFT" },
    { 0x10000, "SPEAKER_TOP_BACK_CENTER" },
    { 0x20000, "SPEAKER_TOP_BACK_RIGHT" }
  };
  std::vector<std::string> out;
  for (const auto& entry : kBits) {
    if (mask & entry.bit) out.emplace_back(entry.name);
  }
  return out;
}

std::vector<DeviceCapability> enumerateRenderDevices() {
  std::vector<DeviceCapability> result;
#ifdef _WIN32
  IMMDeviceEnumerator* enumerator = nullptr;
  HRESULT hr = CoCreateInstance(
      __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
      __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
  if (FAILED(hr) || !enumerator) return result;

  std::string defaultId;
  IMMDevice* defaultDev = nullptr;
  if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &defaultDev)) && defaultDev) {
    LPWSTR wid = nullptr;
    if (SUCCEEDED(defaultDev->GetId(&wid)) && wid) {
      defaultId = wideToUtf8(wid);
      CoTaskMemFree(wid);
    }
    defaultDev->Release();
  }

  IMMDeviceCollection* collection = nullptr;
  if (SUCCEEDED(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &collection)) && collection) {
    UINT count = 0;
    collection->GetCount(&count);
    for (UINT i = 0; i < count; ++i) {
      IMMDevice* dev = nullptr;
      if (FAILED(collection->Item(i, &dev)) || !dev) continue;

      DeviceCapability cap;
      LPWSTR wid = nullptr;
      if (SUCCEEDED(dev->GetId(&wid)) && wid) {
        cap.id = wideToUtf8(wid);
        CoTaskMemFree(wid);
      }
      cap.isDefault = (cap.id == defaultId);

      IPropertyStore* props = nullptr;
      if (SUCCEEDED(dev->OpenPropertyStore(STGM_READ, &props)) && props) {
        PROPVARIANT pv;
        PropVariantInit(&pv);
        if (SUCCEEDED(props->GetValue(PKEY_Device_FriendlyName, &pv)) && pv.vt == VT_LPWSTR) {
          cap.name = wideToUtf8(pv.pwszVal);
        }
        PropVariantClear(&pv);
        props->Release();
      }
      if (cap.name.empty()) cap.name = "Windows Audio Device " + std::to_string(i + 1);

      // Probe WASAPI mix format
      IAudioClient* audioClient = nullptr;
      if (SUCCEEDED(dev->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                  reinterpret_cast<void**>(&audioClient))) && audioClient) {
        WAVEFORMATEX* mixFmt = nullptr;
        if (SUCCEEDED(audioClient->GetMixFormat(&mixFmt)) && mixFmt) {
          cap.channels = mixFmt->nChannels;
          cap.sampleRate = static_cast<int>(mixFmt->nSamplesPerSec);
          if (mixFmt->wFormatTag == WAVE_FORMAT_EXTENSIBLE && mixFmt->cbSize >= 22) {
            auto* ext = reinterpret_cast<WAVEFORMATEXTENSIBLE*>(mixFmt);
            cap.channelMask = ext->dwChannelMask;
            cap.channelMaskNames = channelMaskToNames(cap.channelMask);
          }
          CoTaskMemFree(mixFmt);
        }
        audioClient->Release();
      }

      // Probe Windows Spatial Sound (ISpatialAudioClient)
      ISpatialAudioClient* spatialClient = nullptr;
      HRESULT shr = dev->Activate(__uuidof(ISpatialAudioClient), CLSCTX_ALL, nullptr,
                                  reinterpret_cast<void**>(&spatialClient));
      if (SUCCEEDED(shr) && spatialClient) {
        HRESULT availHr = spatialClient->IsSpatialAudioStreamAvailable(
            __uuidof(ISpatialAudioObjectRenderStream), nullptr);
        if (SUCCEEDED(availHr)) {
          cap.spatialAudioSupported = true;
          AudioObjectType nativeMask = AudioObjectType_None;
          if (SUCCEEDED(spatialClient->GetNativeStaticObjectTypeMask(&nativeMask))) {
            cap.spatialNativeStaticMask = static_cast<uint32_t>(nativeMask);
            cap.spatialHasHeightObjects =
                (cap.spatialNativeStaticMask & kHeightSpatialMask) == kHeightSpatialMask;
          }
          UINT32 maxDyn = 0;
          if (SUCCEEDED(spatialClient->GetMaxDynamicObjectCount(&maxDyn))) {
            cap.spatialMaxDynamicObjects = maxDyn;
          }
        } else {
          cap.spatialAudioSupported = false;
          cap.spatialError = "Spatial Audio stream not available (HRESULT " + hrToString(availHr) +
              "). Enable 'Dolby Atmos for home theater' in Windows Sound Settings.";
        }
        spatialClient->Release();
      } else {
        cap.spatialAudioSupported = false;
        cap.spatialError = "ISpatialAudioClient unavailable (HRESULT " + hrToString(shr) + ").";
      }

      result.push_back(std::move(cap));
      dev->Release();
    }
    collection->Release();
  }
  enumerator->Release();
#endif
  return result;
}

std::string deviceCapabilitiesToJson(const std::vector<DeviceCapability>& devs) {
  std::ostringstream oss;
  oss << "[";
  for (size_t i = 0; i < devs.size(); ++i) {
    const auto& d = devs[i];
    if (i > 0) oss << ",";
    oss << "{"
        << "\"id\":\"" << jsonEscape(d.id) << "\","
        << "\"name\":\"" << jsonEscape(d.name) << "\","
        << "\"isDefault\":" << (d.isDefault ? "true" : "false") << ","
        << "\"channels\":" << d.channels << ","
        << "\"sampleRate\":" << d.sampleRate << ","
        << "\"channelMask\":" << d.channelMask << ","
        << "\"channelMaskNames\":[";
    for (size_t k = 0; k < d.channelMaskNames.size(); ++k) {
      if (k > 0) oss << ",";
      oss << "\"" << jsonEscape(d.channelMaskNames[k]) << "\"";
    }
    oss << "],"
        << "\"spatialAudioSupported\":" << (d.spatialAudioSupported ? "true" : "false") << ","
        << "\"spatialNativeStaticMask\":" << d.spatialNativeStaticMask << ","
        << "\"spatialHasHeightObjects\":" << (d.spatialHasHeightObjects ? "true" : "false") << ","
        << "\"spatialMaxDynamicObjects\":" << d.spatialMaxDynamicObjects;
    if (!d.spatialError.empty()) {
      oss << ",\"spatialError\":\"" << jsonEscape(d.spatialError) << "\"";
    }
    oss << "}";
  }
  oss << "]";
  return oss.str();
}

} // namespace atmos
