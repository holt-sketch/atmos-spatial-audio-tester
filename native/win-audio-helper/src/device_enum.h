#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace atmos {

struct DeviceCapability {
  std::string id;
  std::string name;
  bool isDefault = false;
  int channels = 2;
  int sampleRate = 48000;
  uint32_t channelMask = 0;
  std::vector<std::string> channelMaskNames;
  bool spatialAudioSupported = false;
  uint32_t spatialNativeStaticMask = 0;
  bool spatialHasHeightObjects = false;
  uint32_t spatialMaxDynamicObjects = 0;
  std::string spatialError;
};

std::vector<DeviceCapability> enumerateRenderDevices();
std::vector<std::string> channelMaskToNames(uint32_t mask);
std::string deviceCapabilitiesToJson(const std::vector<DeviceCapability>& devs);

} // namespace atmos
