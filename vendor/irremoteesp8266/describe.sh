#!/bin/sh
# See describe.mts
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar xzf vendor/irremoteesp8266/source.tar.gz -C "$work"
node --experimental-transform-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/setup.mjs vendor/irremoteesp8266/describe.mts "$work"
