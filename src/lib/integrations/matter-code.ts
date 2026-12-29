// A Matter code as Apple Home shows it, while it is typed: 1234-567-8901, and a long one's maker and product after that.
// at: where the cursor is; it stays behind the same digit. Anything but digits (a QR code's text, MT:…) is left alone
export function spacedCode(text: string, at = text.length): { text: string; at: number } {
  if (/[^\d\s-]/.test(text)) return { text, at };
  const digits = (s: string) => s.replace(/\D/g, ""), spaced = (s: string) => [s.slice(0, 4), s.slice(4, 7), s.slice(7, 11), s.slice(11, 16), s.slice(16)].filter(Boolean).join("-");
  return { text: spaced(digits(text)), at: spaced(digits(text.slice(0, at))).length };
}
