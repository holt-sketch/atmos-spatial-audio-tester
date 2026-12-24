#pragma once

#include "protocol.h"
#include <atomic>
#include <thread>

namespace atmos {

class WasapiBackend : public AudioBackendBase {
public:
  explicit WasapiBackend(bool exclusiveMode);
  ~WasapiBackend() override;

  StreamOpenResult open(const std::string& deviceId, PcmRingBuffer* ring) override;
  void close() override;

private:
  bool exclusive_;
  std::atomic<bool> running_{false};
  std::thread renderThread_;
  PcmRingBuffer* ring_ = nullptr;
  int channels_ = 0;
  int sampleRate_ = 48000;
  bool isFloat_ = true;
  int bitsPerSample_ = 32;

#ifdef _WIN32
  void* audioClient_ = nullptr;
  void* renderClient_ = nullptr;
  void* eventHandle_ = nullptr;
  uint32_t bufferFrameCount_ = 0;
  void renderLoop();
#endif
};

} // namespace atmos
