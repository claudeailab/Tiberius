import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getCountries } from "libphonenumber-js/min";
import { countryAt } from "@/lib/country";

test("the country of a timezone, by any of its names, else of the language", () => {
  const all = getCountries();
  for (const [zone, country] of [["Europe/London", "GB"], ["Europe/Athens", "GR"], ["Europe/Zurich", "CH"], ["Europe/Berlin", "DE"], ["America/New_York", "US"], ["America/Toronto", "CA"], ["Asia/Kolkata", "IN"], ["Asia/Calcutta", "IN"], ["Australia/Sydney", "AU"], ["Europe/Oslo", "NO"], ["Europe/Kyiv", "UA"]]) assert.equal(countryAt(zone, all), country, zone);
  assert.equal(countryAt("UTC", all, "en-GB"), "GB");
  assert.equal(countryAt("UTC", all, "en"), undefined);
});
