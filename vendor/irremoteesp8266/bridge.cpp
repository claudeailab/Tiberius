// What Tiberius asks of IRremoteESP8266, compiled with it to ac.wasm (build.sh). The library itself is unchanged.
// Numbers go in and out through `numbers`, text comes out as JSON through `text`.
#include <cstdio>
#include <string>
#include "IRac.h"
#include "IRrecv.h"
#include "IRsend_test.h"
#include "IRutils.h"

extern uint32_t _IRtimer_unittest_now;
Sent sent;

namespace {
const int kMost = 8192;
int32_t numbers[kMost];
std::string text;
uint16_t raw[kMost];

// Every decoder the library tries, in its order: made from IRrecv::decode by build.sh
typedef bool (*Decoder)(IRrecv *r, decode_results *results, uint16_t offset);
const Decoder decoders[] = {
#include "decoders.inc"
};

const int kFields = 18;
void stateTo(const stdAc::state_t &s, int32_t *n) {
  const int32_t all[kFields] = {
      s.protocol, s.model, s.power, static_cast<int32_t>(s.mode), static_cast<int32_t>(s.degrees * 10 + (s.degrees < 0 ? -0.5 : 0.5)), s.celsius,
      static_cast<int32_t>(s.fanspeed), static_cast<int32_t>(s.swingv), static_cast<int32_t>(s.swingh),
      s.quiet, s.turbo, s.econo, s.light, s.filter, s.clean, s.beep, s.sleep, s.clock};
  for (int i = 0; i < kFields; i++) n[i] = all[i];
}
stdAc::state_t stateFrom(const int32_t *n) {
  stdAc::state_t s;
  s.protocol = static_cast<decode_type_t>(n[0]);
  s.model = n[1];
  s.power = n[2];
  s.mode = static_cast<stdAc::opmode_t>(n[3]);
  s.degrees = n[4] / 10.0f;
  s.celsius = n[5];
  s.fanspeed = static_cast<stdAc::fanspeed_t>(n[6]);
  s.swingv = static_cast<stdAc::swingv_t>(n[7]);
  s.swingh = static_cast<stdAc::swingh_t>(n[8]);
  s.quiet = n[9];
  s.turbo = n[10];
  s.econo = n[11];
  s.light = n[12];
  s.filter = n[13];
  s.clean = n[14];
  s.beep = n[15];
  s.sleep = n[16];
  s.clock = n[17];
  return s;
}

// What this version of the library's common interface reads wrongly, read with the protocol's own class
void corrected(const decode_results &r, stdAc::state_t *s, const stdAc::state_t *prev) {
  if (r.decode_type == decode_type_t::PANASONIC_AC && s->model == kPanasonicCkp)  // Its power bit is a press of the button
    s->power = prev ? prev->power != s->power : true;
  if (r.decode_type == decode_type_t::RHOSS) {  // Without its lowest temperature
    IRRhossAc ac(0);
    ac.setRaw(r.state);
    s->degrees = ac.getTemp();
  } else if (r.decode_type == decode_type_t::DELONGHI_AC) {  // Without its mode
    IRDelonghiAc ac(0);
    ac.setRaw(r.value);
    s->mode = IRDelonghiAc::toCommonMode(ac.getMode());
  } else if (r.decode_type == decode_type_t::EUROM) {  // Always Cool 23
    const uint8_t b = r.state[2];
    s->sleep = r.state[5] & kEuromSleepEnabled ? 0 : -1;
    if (b == kEuromDehumidify) s->mode = stdAc::opmode_t::kDry;
    else if (b == kEuromVentilate) s->mode = stdAc::opmode_t::kFan;
    else {
      s->mode = (b & 0x07) == kEuromHeat ? stdAc::opmode_t::kHeat : stdAc::opmode_t::kCool;
      s->degrees = b & kEuromMaxTempFlag ? kEuromMaxTempC : kEuromMinTempC + (b >> 4);
    }
  }
}

// What it can't send, or sends wrongly, sent with the protocol's own class. False: it isn't one of those
bool sentItself(const stdAc::state_t &s, const stdAc::state_t *prev) {
  const bool pressed = s.power != (prev ? prev->power : !s.power);
  if (s.protocol == decode_type_t::ECOCLIM) {  // Takes "I feel" for sleep, and so sends Sleep whatever the mode
    IREcoclimAc ac(0);
    ac.setPower(s.power);
    ac.setMode(s.sleep >= 0 ? kEcoclimSleep : IREcoclimAc::convertMode(s.mode));
    ac.setTemp(s.degrees);
    ac.setSensorTemp(s.degrees);
    ac.setFan(IREcoclimAc::convertFan(s.fanspeed));
    ac.send();
  } else if (s.protocol == decode_type_t::KELON) {  // Goes back to the mode before it, Heat, when it isn't super cool
    IRKelonAc ac(0);
    ac.setMode(IRKelonAc::convertMode(s.mode));
    ac.setFan(IRKelonAc::convertFan(s.fanspeed));
    if (s.mode == stdAc::opmode_t::kCool || s.mode == stdAc::opmode_t::kHeat) ac.setTemp(s.degrees);
    ac.setSleep(s.sleep >= 0);
    if (s.turbo) ac.setSupercool(true);
    ac.setTogglePower(pressed);
    ac.setToggleSwingVertical((s.swingv != stdAc::swingv_t::kOff) != (prev && prev->swingv != stdAc::swingv_t::kOff));
    ac.send();
  } else {
    return false;
  }
  return true;
}

int putSent() {
  const int n = sent.timings.size();
  if (n > kMost) return -1;
  for (int i = 0; i < n; i++) numbers[i] = sent.timings[i];
  return n;
}
}  // namespace

extern "C" {
int32_t *numbersAt() { return numbers; }
const char *textAt() { return text.c_str(); }
int fields() { return kFields; }
int frequency() { return sent.freq; }

// numbers: the timings, unsigned, from the first mark to the last. known: the state before it as fields after them, or 0.
// tolerance: how far a timing may be off, in percent. which: only that decoder,
// or -1. text: what each decoder that knows it makes of it
int recognise(int n, int known, int tolerance, int which) {
  text = "[";
  if (n < 1 || n + kFields > kMost) return -1;
  stdAc::state_t before;
  if (known) before = stateFrom(numbers + n);
  IRrecv receiver(0);
  receiver.setTolerance(tolerance);
  const int count = sizeof(decoders) / sizeof(decoders[0]);
  for (int at = which < 0 ? 0 : which; at < (which < 0 ? count : which + 1); at++) {
    for (int i = 0; i < n; i++) raw[i + 1] = numbers[i] / kRawTick > UINT16_MAX ? UINT16_MAX : numbers[i] / kRawTick;
    raw[0] = 0;
    raw[n + 1] = 0;
    decode_results r;
    r.decode_type = decode_type_t::UNKNOWN;
    r.bits = 0;
    r.value = r.address = r.command = 0;
    r.overflow = r.repeat = false;
    for (uint16_t i = 0; i < kStateSizeMax; i++) r.state[i] = 0;
    r.rawbuf = raw;
    r.rawlen = n + 1;
    if (!decoders[at](&receiver, &r, kStartOffset)) continue;
    char line[64];
    const bool bytes = hasACState(r.decode_type);
    if (text.size() > 1) text += ",";
    snprintf(line, sizeof(line), "{\"at\":%d,\"name\":\"", at);
    text += line;
    text += typeToString(r.decode_type);
    snprintf(line, sizeof(line), "\",\"bits\":%d,\"data\":\"", r.bits);
    text += line;
    if (bytes) {
      for (int i = 0; i < r.bits / 8; i++) { snprintf(line, sizeof(line), "%02X", r.state[i]); text += line; }
    } else {
      snprintf(line, sizeof(line), "%016llX", static_cast<unsigned long long>(r.value));
      text += line;
    }
    text += "\"";
    stdAc::state_t s;
    if (IRac::isProtocolSupported(r.decode_type) && IRAcUtils::decodeToState(&r, &s, known ? &before : NULL)) {
      int32_t all[kFields];
      corrected(r, &s, known ? &before : NULL);
      stateTo(s, all);
      text += ",\"state\":[";
      for (int i = 0; i < kFields; i++) { snprintf(line, sizeof(line), i ? ",%d" : "%d", static_cast<int>(all[i])); text += line; }
      text += "]";
    }
    text += "}";
  }
  text += "]";
  return text.size();
}

// numbers: a state's fields, then those of the state before it (known). Answers how many timings are in numbers; -1: it can't
int encode(int known) {
  sent = Sent();
  const stdAc::state_t next = stateFrom(numbers), before = stateFrom(numbers + kFields);
  if (sentItself(next, known ? &before : NULL)) return putSent();
  IRac ac(0);
  return ac.sendAc(next, known ? &before : NULL) ? putSent() : -1;
}

// numbers: a message's bytes. Its timings, as encode
int bytes(int type, int n) {
  uint8_t state[kStateSizeMax];
  if (n < 1 || n > kStateSizeMax) return -1;
  for (int i = 0; i < n; i++) state[i] = numbers[i];
  sent = Sent();
  IRsendTest out(0);
  return out.send(static_cast<decode_type_t>(type), state, n) ? putSent() : -1;
}
int value(int type, int high, int low, int bits) {
  sent = Sent();
  IRsendTest out(0);
  const uint64_t v = static_cast<uint64_t>(static_cast<uint32_t>(high)) << 32 | static_cast<uint32_t>(low);
  return out.send(static_cast<decode_type_t>(type), v, bits, IRsend::minRepeats(static_cast<decode_type_t>(type))) ? putSent() : -1;
}

// The makers' models a protocol tells apart, by their number: in text
int models(int type) {
  text = "{";
  for (int m = 0; m <= 10; m++) {
    const String name = irutils::modelToStr(static_cast<decode_type_t>(type), m);
    if (name == "UNKNOWN") continue;
    if (text.size() > 1) text += ",";
    text += "\"" + std::to_string(m) + "\":\"" + name + "\"";
  }
  text += "}";
  return text.size();
}

// Which protocols have a state here: those of its common interface, and Kelon168, which
// has a class but isn't in it. Without York, whose power button the library doesn't know
int protocols() {
  text = "{";
  for (int t = 1; t <= kLastDecodeType; t++) {
    if (t == decode_type_t::YORK) continue;
    if (!IRac::isProtocolSupported(static_cast<decode_type_t>(t)) && t != decode_type_t::KELON168) continue;
    if (text.size() > 1) text += ",";
    text += "\"" + typeToString(static_cast<decode_type_t>(t)) + "\":" + std::to_string(t);
  }
  text += "}";
  return text.size();
}
}
