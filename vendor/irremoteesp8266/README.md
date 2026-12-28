# IRremoteESP8266, as WebAssembly

Tiberius knows how the remotes of air conditioners speak from [IRremoteESP8266](https://github.com/crankyoldgit/IRremoteESP8266), © its authors, under the **GNU Lesser General Public License 2.1** (`LICENSE.txt`).

| File | What it is |
|---|---|
| `source.tar.gz` | The library's source, unchanged: version 2.9.0, commit `1e2f0f3ef0a93cbf2a8ddb2e95130f8f4c584b3f` |
| `bridge.cpp`, `IRsend_test.h` | What Tiberius asks of it, and a sender that writes the timings down instead of blinking a light. Same licence |
| `ac.wasm` | Both, compiled. Tiberius loads this file when it runs, so it can be replaced |
| `build.sh` | Compiles `ac.wasm` |
| `describe.sh`, `describe.mts` | Writes `src/lib/integrations/infrared/protocols.json`: what each protocol can be told, by sending and reading back every setting |

The recorded signals in `tests/infrared-signals.json` come from the library's own tests, under the same licence.

## Using another version of the library

1. Put its `src` folder, `LICENSE.txt`, `SupportedProtocols.md` and `README.md` in `source.tar.gz`.
2. `ZIG=/path/to/zig sh vendor/irremoteesp8266/build.sh` ([Zig](https://ziglang.org/download/) is one folder, nothing to install).
3. `sh vendor/irremoteesp8266/describe.sh`, then `npm test`.

In a container only step 2 is needed: replace `/app/vendor/irremoteesp8266/ac.wasm`.

## What `bridge.cpp` does differently

The library's common interface sends or reads a few protocols wrongly. There the bridge uses the protocol's own class: Kelon and EcoClim (sending), Rhoss, Delonghi, Eurom and Panasonic CKP (reading). York is left out: its power button isn't implemented in the library.
