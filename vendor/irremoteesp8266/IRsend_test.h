// The library's own hook for running without an ESP: with UNIT_TEST it sends through a class of this name. Here it keeps the
// marks and spaces instead of lighting an LED (bridge.cpp)
#pragma once
#include <vector>
#include "IRrecv.h"
#include "IRsend.h"

struct Sent {
  std::vector<int32_t> timings;  // Microseconds: marks above zero, spaces below
  uint32_t freq = 0;
  void add(int32_t t) {
    if (!t) return;
    if (!timings.empty() && (timings.back() > 0) == (t > 0)) timings.back() += t;
    else if (t > 0 || !timings.empty()) timings.push_back(t);
  }
};
extern Sent sent;

class IRsendTest : public IRsend {
 public:
  decode_results capture;
  explicit IRsendTest(uint16_t pin, bool inverted = false, bool modulated = true) : IRsend(pin, inverted, modulated) {}
  void makeDecodeResult(uint16_t = 0) {}
  uint16_t mark(uint16_t usec) override {
    sent.add(usec);
    if (!sent.freq) sent.freq = _freq_unittest;
    return 0;
  }
  void space(uint32_t usec) override { sent.add(-static_cast<int32_t>(usec)); }
};
