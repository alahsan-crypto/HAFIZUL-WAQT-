// Admin text fields show simple Bangla chips instead of {{prayer}}-style codes.
// The database (and the engine) keep the {{code}} form; the editor converts
// on load and on save, so old messages keep working unchanged.
export const PLACEHOLDERS = [
  { key: "prayer", label: "ওয়াক্তের নাম" },
  { key: "time", label: "সময়" },
  { key: "jamaat", label: "জামাতের সময়" },
  { key: "minutes", label: "কত মিনিট" },
  { key: "when", label: "আগে/পরে" },
  { key: "location", label: "মসজিদ/এলাকা" },
  { key: "date", label: "তারিখ" },
];
const OPEN = "«", CLOSE = "»";
export const chip = (label) => `${OPEN}${label}${CLOSE}`;

/** "{{prayer}}-এর সময়" → "«ওয়াক্তের নাম»-এর সময়" */
export function toFriendly(text = "") {
  return PLACEHOLDERS.reduce((s, p) => s.split(`{{${p.key}}}`).join(chip(p.label)), String(text ?? ""));
}

/** "«ওয়াক্তের নাম»-এর সময়" → "{{prayer}}-এর সময়" */
export function fromFriendly(text = "") {
  return PLACEHOLDERS.reduce((s, p) => s.split(chip(p.label)).join(`{{${p.key}}}`), String(text ?? ""));
}

/** Insert a chip at the cursor of an input/textarea; returns the new value and cursor. */
export function insertAt(value = "", start, end, label) {
  const v = String(value ?? "");
  const a = Number.isInteger(start) ? start : v.length;
  const b = Number.isInteger(end) ? end : a;
  const c = chip(label);
  return { value: v.slice(0, a) + c + v.slice(b), cursor: a + c.length };
}
