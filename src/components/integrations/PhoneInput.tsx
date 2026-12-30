"use client";

import { useMemo, useState } from "react";
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode } from "libphonenumber-js/min";
import { PickMenu } from "@/components/automations/PickMenu";
import { useDateTime } from "@/components/DateTimeProvider";
import { Input } from "@/components/ui/input";
import { PHONE } from "@/lib/integrations/sms-types";
import { countryAt } from "@/lib/country";

let last: CountryCode | undefined;   // chosen before: the next number is most likely from there too

const nameOf = (c: string) => new Intl.DisplayNames("en", { type: "region" }).of(c) ?? c;
const local = (n: { formatInternational(): string; countryCallingCode: string }) => n.formatInternational().slice(n.countryCallingCode.length + 1).trim();

// A phone number: its country from a list, with the prefix, and the number as people there write it. Tells the whole number
// ("+44…"), or null while it isn't one. A whole number that is pasted chooses its country. Loaded by itself (next/dynamic): it knows every country's numbers
export default function PhoneInput({ label, value, onChange, onEnter }: { label: string; value?: string; onChange: (number: string | null) => void; onEnter?: () => void }) {
  const { prefs } = useDateTime();
  const [first] = useState(() => value ? parsePhoneNumberFromString(value) : undefined);
  const [country, setCountry] = useState<CountryCode | undefined>(() => first?.country ?? last ?? countryAt(prefs.timezone, getCountries(), navigator.language) as CountryCode | undefined);
  const [text, setText] = useState(() => first ? local(first) : value ?? "");
  const [left, setLeft] = useState(false);
  const countries = useMemo(() => getCountries().map(c => ({ value: c, label: nameOf(c), note: `+${getCountryCallingCode(c)}`, words: `${c} +${getCountryCallingCode(c)}` })), []);

  const read = (t: string, c?: CountryCode) => { const n = parsePhoneNumberFromString(t, c); return n?.isPossible() && PHONE.test(n.number) ? n : null; };
  function change(typed: string, c: CountryCode | undefined) {
    const t = typed.replace(/^\s*00/, "+"), n = read(t, c), whole = t.trimStart().startsWith("+") && n?.country;
    if (whole) { last = whole; setCountry(whole); setText(local(n)); } else { setCountry(c); setText(t); }
    onChange(n?.number ?? null);
  }
  const wrong = text.trim() && !read(text, country) ? validatePhoneNumberLength(text, country) ?? "INVALID_LENGTH" : null;
  const says = !wrong ? null : !country ? "Choose the country" : wrong === "TOO_LONG" ? `Too long for ${nameOf(country)}` : !left ? null : wrong === "TOO_SHORT" ? `Too short for ${nameOf(country)}` : `Not a number of ${nameOf(country)}`;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex min-w-0 gap-2">
        <div className="shrink-0"><PickMenu label="Country" items={countries} value={country} shown={country && `${country} +${getCountryCallingCode(country)}`} placeholder="Country" onChange={c => { last = c; change(text, c); }} /></div>
        <Input type="tel" inputMode="tel" autoComplete="off" value={text} maxLength={30} aria-label={label} placeholder="Number" className="min-w-0 flex-1"
          onChange={e => change(e.target.value, country)} onFocus={() => setLeft(false)} onBlur={() => setLeft(true)} onKeyDown={e => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }} />
      </div>
      {says && <span className="text-xs text-warning">{says}</span>}
    </div>
  );
}
