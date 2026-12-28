#!/bin/sh
# Compiles IRremoteESP8266 (unchanged, from source.tar.gz here) and bridge.cpp to ac.wasm.
# Needs Zig (ziglang.org/download, one folder, nothing to install): ZIG=/path/to/zig sh build.sh
# To use another version of the library, replace source.tar.gz (README.md) and run it again.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar xzf "$here/source.tar.gz" -C "$work"
cp "$here/bridge.cpp" "$here/IRsend_test.h" "$work/"
# IRrecv::decode tries its decoders one after the other and stops at the first: here each of them is a step of its own
sed -n '/^bool IRrecv::decode(/,/^}/p' "$work/src/IRrecv.cpp" | sed 's://.*$::' | tr '\n' ' ' | sed 's:/\*[^*]*\*/::g' \
  | grep -oE 'decode[A-Za-z0-9_]+\(results(, [^;{|]*)?\) *(\|\||\) *(return|\{))' \
  | sed -E 's/ *(\|\||\) *(return|\{))$//' | grep -vE 'decodeHash|decodeNEC\(results, offset, kNECBits' \
  | sed 's/.*/[](IRrecv *r, decode_results *results, uint16_t offset) { (void)offset; return r->&; },/' > "$work/decoders.inc"
"${ZIG:-zig}" c++ -target wasm32-wasi -mexec-model=reactor -Oz -DNDEBUG -DUNIT_TEST -D_IR_LOCALE_=en-AU -std=gnu++17 -fno-exceptions -fno-rtti -w \
  -I"$work" -I"$work/src" "$work"/src/*.cpp "$work/bridge.cpp" -o "$here/ac.wasm" -Wl,--strip-all \
  -Wl,--export=numbersAt,--export=textAt,--export=fields,--export=frequency,--export=recognise,--export=encode,--export=bytes,--export=value,--export=protocols,--export=models
ls -l "$here/ac.wasm"
