#include "device_enum.h"
#include "protocol.h"
#include "spatial_backend.h"
#include "wasapi_backend.h"

#include <iostream>
#include <memory>
#include <sstream>
#include <string>

#ifdef _WIN32
#include <windows.h>
#include <objbase.h>
#endif

namespace {

void emitJson(const std::string& json) {
  std::cout << json << "\n" << std::flush;
}

} // namespace

int main() {
#ifdef _WIN32
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
#endif

  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);

  atmos::PcmRingBuffer ringBuffer;
  std::unique_ptr<atmos::AudioBackendBase> activeBackend;

  emitJson("{\"event\":\"ready\",\"protocol\":1}");

  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;

    const std::string cmd = atmos::jsonGetString(line, "cmd");
    const std::string reqId = atmos::jsonGetString(line, "reqId");

    if (cmd == "list_devices") {
      auto devs = atmos::enumerateRenderDevices();
      std::ostringstream oss;
      oss << "{\"reqId\":\"" << atmos::jsonEscape(reqId)
          << "\",\"ok\":true,\"devices\":" << atmos::deviceCapabilitiesToJson(devs) << "}";
      emitJson(oss.str());
    } else if (cmd == "open") {
      const std::string backend = atmos::jsonGetString(line, "backend");
      const std::string deviceId = atmos::jsonGetString(line, "deviceId");

      if (activeBackend) {
        activeBackend->close();
        activeBackend.reset();
      }
      ringBuffer.clear();

      if (backend == "windows-spatial-sound") {
        activeBackend = std::make_unique<atmos::SpatialSoundBackend>();
      } else if (backend == "wasapi-exclusive") {
        activeBackend = std::make_unique<atmos::WasapiBackend>(true);
      } else {
        activeBackend = std::make_unique<atmos::WasapiBackend>(false);
      }

      auto res = activeBackend->open(deviceId, &ringBuffer);
      if (!res.ok) {
        activeBackend.reset();
        std::ostringstream oss;
        oss << "{\"reqId\":\"" << atmos::jsonEscape(reqId)
            << "\",\"ok\":false,\"error\":\"" << atmos::jsonEscape(res.error) << "\"}";
        emitJson(oss.str());
      } else {
        std::ostringstream oss;
        oss << "{\"reqId\":\"" << atmos::jsonEscape(reqId)
            << "\",\"ok\":true,"
            << "\"backend\":\"" << atmos::jsonEscape(res.backend) << "\","
            << "\"deviceId\":\"" << atmos::jsonEscape(res.deviceId) << "\","
            << "\"deviceName\":\"" << atmos::jsonEscape(res.deviceName) << "\","
            << "\"channels\":" << res.channels << ","
            << "\"sampleRate\":" << res.sampleRate << ","
            << "\"channelMask\":" << res.channelMask << ","
            << "\"spatialAvailable\":" << (res.spatialAvailable ? "true" : "false") << ","
            << "\"spatialIncludesHeights\":" << (res.spatialIncludesHeights ? "true" : "false") << ","
            << "\"spatialMaxDynamicObjects\":" << res.spatialMaxDynamicObjects
            << "}";
        emitJson(oss.str());
      }
    } else if (cmd == "pcm") {
      const std::string b64 = atmos::jsonGetString(line, "b64");
      if (!b64.empty()) {
        auto bytes = atmos::base64Decode(b64);
        const size_t floatCount = bytes.size() / sizeof(float);
        if (floatCount > 0) {
          ringBuffer.push(reinterpret_cast<const float*>(bytes.data()), floatCount);
        }
      }
    } else if (cmd == "clear") {
      ringBuffer.clear();
    } else if (cmd == "close") {
      if (activeBackend) {
        activeBackend->close();
        activeBackend.reset();
      }
      ringBuffer.clear();
      emitJson("{\"reqId\":\"" + atmos::jsonEscape(reqId) + "\",\"ok\":true}");
    } else if (cmd == "quit") {
      break;
    }
  }

  if (activeBackend) {
    activeBackend->close();
    activeBackend.reset();
  }

#ifdef _WIN32
  CoUninitialize();
#endif
  return 0;
}
