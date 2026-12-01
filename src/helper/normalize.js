const TOKEN_FIELDS = [
  "vertical",
  "companyType",
  "supportMotion",
  "kycAmlIntensity",
];

const REGION_NAMES = new Map([
  "United States", "United Kingdom", "Europe", "Canada", "Australia", "Brazil",
  "Ontario", "New Jersey", "Malta", "Latin America", "LatAm", "Asia", "Africa", "Global",
].map(name => [name.toLowerCase(), name]));

function isPlainObject(value) {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function normalizeToken(value) {
  if (typeof value !== "string") return null;

  const token = value.trim().toLowerCase();
  return /^[a-z0-9_]{1,40}$/.test(token) ? token : null;
}

function normalizeRegions(value) {
  if (!Array.isArray(value)) return [];

  const regions = [];
  const seen = new Set();

  for (const region of value.slice(0, 20)) {
    if (typeof region !== "string") continue;

    const trimmed = region.trim();
    if (trimmed.length === 0 || trimmed.length > 30) continue;

    const code = trimmed.replaceAll(".", "");
    let canonical = null;
    if (/^[A-Za-z]{2,3}$/.test(code)) {
      canonical = code.toUpperCase();
    } else {
      canonical = REGION_NAMES.get(trimmed.toLowerCase()) ?? null;
    }
    if (canonical === null || seen.has(canonical)) continue;

    seen.add(canonical);
    regions.push(canonical);
    if (regions.length === 5) break;
  }

  return regions;
}

function normalizeConfidence(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return value >= 0 && value <= 1 ? value : 0;
}

export function normalizeHelperResponse(raw) {
  if (!isPlainObject(raw)) return null;

  const fields = {};
  for (const key of TOKEN_FIELDS) {
    const token = normalizeToken(raw[key]);
    if (token !== null) fields[key] = token;
  }

  const regions = normalizeRegions(raw.operatingRegions);
  if (regions.length > 0) fields.operatingRegions = regions;

  if (typeof raw.isCryptoRelated === "boolean") {
    fields.isCryptoRelated = raw.isCryptoRelated;
  }

  fields.confidence = normalizeConfidence(raw.confidence);
  return fields;
}
