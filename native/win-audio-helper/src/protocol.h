#pragma once

#include <atomic>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

namespace atmos {

/** Lock-free-style thread-safe ring buffer for interleaved float32 PCM audio */
class PcmRingBuffer {
public:
  explicit PcmRingBuffer(size_t capacitySamples = 48000 * 12 / 5) // ~200 ms @ 48kHz 12ch
      : buf_(capacitySamples, 0.0f), capacity_(capacitySamples) {}

  void clear() {
    std::lock_guard<std::mutex> lock(mu_);
    readPos_ = 0;
    writePos_ = 0;
    size_ = 0;
  }

  void push(const float* data, size_t count) {
    std::lock_guard<std::mutex> lock(mu_);
    for (size_t i = 0; i < count; ++i) {
      if (size_ == capacity_) {
        // Drop oldest sample on overflow to keep latency bounded
        readPos_ = (readPos_ + 1) % capacity_;
        --size_;
      }
      buf_[writePos_] = data[i];
      writePos_ = (writePos_ + 1) % capacity_;
      ++size_;
    }
  }

  /** Pops up to `count` samples; pads remainder with digital silence (0.0f) */
  size_t pop(float* out, size_t count) {
    std::lock_guard<std::mutex> lock(mu_);
    const size_t avail = (count < size_) ? count : size_;
    for (size_t i = 0; i < avail; ++i) {
      out[i] = buf_[readPos_];
      readPos_ = (readPos_ + 1) % capacity_;
    }
    size_ -= avail;
    if (avail < count) {
      std::memset(out + avail, 0, (count - avail) * sizeof(float));
    }
    return avail;
  }

private:
  std::mutex mu_;
  std::vector<float> buf_;
  size_t capacity_;
  size_t readPos_ = 0;
  size_t writePos_ = 0;
  size_t size_ = 0;
};

/** Minimal JSON string escaper */
inline std::string jsonEscape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"':  out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char hex[8];
          std::snprintf(hex, sizeof(hex), "\\u%04x", c);
          out += hex;
        } else {
          out.push_back(static_cast<char>(c));
        }
    }
  }
  return out;
}

/** Minimal Base64 decoder for incoming float32 PCM packets */
inline std::vector<uint8_t> base64Decode(const std::string& in) {
  static const int8_t kTable[256] = {
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,
    52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-1,-1,-1,
    -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
    15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
    -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
    41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1
  };
  std::vector<uint8_t> out;
  out.reserve((in.size() * 3) / 4);
  int val = 0, valb = -8;
  for (unsigned char c : in) {
    int8_t d = kTable[c];
    if (d == -1) {
      if (c == '=') break;
      continue;
    }
    val = (val << 6) + d;
    valb += 6;
    if (valb >= 0) {
      out.push_back(static_cast<uint8_t>((val >> valb) & 0xFF));
      valb -= 8;
    }
  }
  return out;
}

/** Extract a simple string field from a flat JSON object line */
inline std::string jsonGetString(const std::string& line, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  size_t pos = line.find(needle);
  if (pos == std::string::npos) return "";
  pos = line.find(':', pos + needle.size());
  if (pos == std::string::npos) return "";
  pos = line.find('"', pos + 1);
  if (pos == std::string::npos) return "";
  std::string result;
  for (size_t i = pos + 1; i < line.size(); ++i) {
    char c = line[i];
    if (c == '\\' && i + 1 < line.size()) {
      result.push_back(line[++i]);
    } else if (c == '"') {
      break;
    } else {
      result.push_back(c);
    }
  }
  return result;
}

inline int jsonGetInt(const std::string& line, const std::string& key, int fallback = 0) {
  const std::string needle = "\"" + key + "\"";
  size_t pos = line.find(needle);
  if (pos == std::string::npos) return fallback;
  pos = line.find(':', pos + needle.size());
  if (pos == std::string::npos) return fallback;
  while (pos + 1 < line.size() && (line[pos + 1] == ' ' || line[pos + 1] == '\t')) ++pos;
  try {
    return std::stoi(line.substr(pos + 1));
  } catch (...) {
    return fallback;
  }
}

struct StreamOpenResult {
  bool ok = false;
  std::string error;
  std::string backend;
  std::string deviceId;
  std::string deviceName;
  int channels = 0;
  int sampleRate = 48000;
  uint32_t channelMask = 0;
  bool spatialAvailable = false;
  bool spatialIncludesHeights = false;
  uint32_t spatialMaxDynamicObjects = 0;
};

class AudioBackendBase {
public:
  virtual ~AudioBackendBase() = default;
  virtual StreamOpenResult open(const std::string& deviceId, PcmRingBuffer* ring) = 0;
  virtual void close() = 0;
};

} // namespace atmos
