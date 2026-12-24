#pragma once

#include "protocol.h"
#include <array>
#include <atomic>
#include <thread>

namespace atmos {

class SpatialSoundBackend : public AudioBackendBase {
public:
  SpatialSoundBackend() = default;
  ~SpatialSoundBackend() override;

  StreamOpenResult open(const std::string& deviceId, PcmRingBuffer* ring) override;
  void close() override;

private:
  std::atomic<bool> running_{false};
  std::thread renderThread_;
  PcmRingBuffer* ring_ = nullptr;
  int sampleRate_ = 48000;

#ifdef _WIN32
  void* spatialClient_ = nullptr;
  void* renderStream_ = nullptr;
  void* eventHandle_ = nullptr;
  std::array<void*, 12> staticObjects_{};
  void renderLoop();
#endif
};

} // namespace atmos
