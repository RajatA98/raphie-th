const INJECTION_PATTERNS = [
  /\bignore\s+(?:(?:all|any|the)\s+)?(?:previous|prior|above)\s+instructions?\b/iu,
  /\bdisregard\s+(?:(?:the|all|your)\s+)?(?:rules|instructions)\b/iu,
  /\bsystem\s+prompt\b/iu,
  /\byou\s+are\s+now\b/iu,
  /\bchange\s+the\s+tone\b/iu,
];

export function clean(text) {
  return String(text)
    .replace(/\p{Cc}/gu, character => (/\s/u.test(character) ? " " : ""))
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

// This is the first layer. Inputs are tagged data, code chooses the tone and writes
// the greeting and sign-off, and every generated output is checked.
function injectionError(value) {
  return INJECTION_PATTERNS.some(pattern => pattern.test(value))
    ? { error: "Please remove instruction-like text from this answer." }
    : null;
}

function validateFreeText(raw, label, limit) {
  const value = clean(raw);
  if (!value) return { error: `${label} is required.` };
  if (value.length > limit) return { error: `${label} must be ${limit} characters or fewer.` };
  return injectionError(value) ?? { ok: true, value };
}

export function validateName(raw) {
  return validateFreeText(raw, "Recipient name", 100);
}

export function validateCompany(raw) {
  return validateFreeText(raw, "Company name", 100);
}

export function validateDescription(raw) {
  return validateFreeText(raw, "Company description", 600);
}

export function validateTone(raw) {
  const value = clean(raw).toLowerCase();
  return value === "direct" || value === "warm"
    ? { ok: true, value }
    : { error: "Tone must be direct or warm." };
}

export function firstName(recipientName) {
  return clean(recipientName).split(" ")[0];
}

export function greetingFor(recipientName) {
  return `Hi ${firstName(recipientName)},`;
}

export function signoffFor(tone) {
  const signoffs = { direct: "Best,\nRaphie", warm: "Warm regards,\nRaphie" };
  return Object.hasOwn(signoffs, tone) ? signoffs[tone] : signoffs.direct;
}
