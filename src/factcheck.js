import { renderEmail } from "./render.js";
import { createViolation, getBodySentences } from "./violations.js";

// This list prevents ordinary hyphenated words and sentence endings from reading as domains.
const KNOWN_TLDS = "com|io|net|org|co|ai|app|dev|gg|bet";
// A run of digits may include decimal or grouping punctuation and an optional percent sign.
const NUMBER_PATTERN = /\d+(?:[,.]\d+)*%?/gu;
// Short call durations are conventional outreach language and do not need context support.
const CALL_DURATION_PATTERN = /\b\d{1,2}[- ]?(?:minute|min)s?\b/giu;
// Explicit schemes and www make a link recognizable even when it has trailing punctuation.
const URL_PATTERN = /(?:https?:\/\/|www\.)\S+/iu;
// Addresses require a dotted domain after the at sign.
const EMAIL_PATTERN = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/iu;
// Only familiar TLDs qualify, which avoids treating U.S. and policy-aware as domains.
const DOMAIN_PATTERN = new RegExp(`\\b[a-z0-9-]+\\.(?:${KNOWN_TLDS})\\b`, "iu");
// Phone numbers allow common visual separators and an optional international prefix.
const PHONE_PATTERN = /\+?\d[\d ().-]{5,}\d/gu;
// These spellings describe the same region for helper support.
const REGION_GROUPS = [
  { name: "United States", spellings: ["US", "U.S.", "USA", "United States"] },
  { name: "United Kingdom", spellings: ["UK", "U.K.", "United Kingdom"] },
  { name: "Europe", spellings: ["EU", "Europe", "European"] },
  { name: "Latin America", spellings: ["LatAm", "Latin America"] },
  { name: "Canada", spellings: ["Canada"] },
  { name: "Ontario", spellings: ["Ontario"] },
  { name: "Australia", spellings: ["Australia"] },
  { name: "Brazil", spellings: ["Brazil"] },
  { name: "New Jersey", spellings: ["New Jersey"] },
  { name: "Malta", spellings: ["Malta"] },
];
// These industry terms require support in the provided inputs or helper facts.
const CRYPTO_PATTERN = /\b(crypto\w*|wallets?|on-?ramps?|blockchain|bitcoin|stablecoins?)\b/iu;
// These phrases are common generic email language the checker should flag.
const AI_TELL_PHRASES = [
  "I hope this email finds you well",
  "I came across",
  "leverage",
  "seamless",
  "robust",
  "streamline",
  "cutting-edge",
  "in today's fast-paced",
  "game-changing",
  "amazing",
];

function getInputs(context) {
  return [context.recipientName, context.companyName, context.description]
    .filter(Boolean)
    .join(" ");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function normalizeNumber(number) {
  return number.replace(/%$/u, "").replace(/,(?=\d{3}(?:,|$))/gu, "");
}

function getNumberTokens(text) {
  return [...text.matchAll(NUMBER_PATTERN)].map(([number]) => normalizeNumber(number));
}

function isNumberSupported(number, inputs) {
  const supportedNumbers = new Set(getNumberTokens(inputs));
  return supportedNumbers.has(normalizeNumber(number));
}

function isCallDurationNumber(number, sentence, numberIndex) {
  const durationPattern = new RegExp(CALL_DURATION_PATTERN.source, "giu");
  return [...sentence.matchAll(durationPattern)].some((match) =>
    match.index === numberIndex
      && normalizeNumber(match[0].match(/^\d+/u)?.[0] ?? "")
      === normalizeNumber(number));
}

// Each unsupported numeric token is located at its body sentence for review.
function checkUnsupportedNumbers(sentences, inputs) {
  const violations = [];
  for (const location of sentences) {
    for (const match of location.sentence.matchAll(NUMBER_PATTERN)) {
      const number = match[0];
      if (!isNumberSupported(number, inputs)
        && !isCallDurationNumber(number, location.sentence, match.index)) {
        violations.push(createViolation(
          "unsupported_number",
          "block",
          `Unsupported number: ${number}`,
          location,
        ));
      }
    }
  }

  return violations;
}

// Contact details are checked in the rendered email, including greeting and sign-off.
function checkContactDetails(wholeEmail) {
  if (!URL_PATTERN.test(wholeEmail)
    && !EMAIL_PATTERN.test(wholeEmail)
    && !DOMAIN_PATTERN.test(wholeEmail)
    && ![...wholeEmail.matchAll(PHONE_PATTERN)].some(([phone]) => {
      const digits = phone.match(/\d/gu)?.length ?? 0;
      return digits >= 7
        && !/^\d{4}-\d{4}$/u.test(phone)
        && !/^\d+(?:\.\d+)+$/u.test(phone);
    })) {
    return [];
  }

  return [createViolation(
    "contact_details",
    "block",
    "Email contains contact details or a URL.",
  )];
}

function makeRegionPattern(spelling) {
  const escapedSpelling = escapeRegExp(spelling);
  const shortCode = ["US", "UK", "EU"].includes(spelling);
  return new RegExp(`(?<![\\w.])${escapedSpelling}(?!\\w)`, shortCode ? "gu" : "giu");
}

function findRegions(text) {
  const foundRegions = [];

  for (const group of REGION_GROUPS) {
    for (const spelling of group.spellings) {
      if (makeRegionPattern(spelling).test(text)) {
        foundRegions.push({ group, spelling });
        break;
      }
    }
  }

  return foundRegions;
}

function helperSupportsRegion(group, helperRegions = []) {
  return helperRegions.some((helperRegion) =>
    group.spellings.some((spelling) =>
      spelling.toLowerCase() === helperRegion.toLowerCase()));
}

function inputSupportsRegion(spelling, inputs) {
  const group = REGION_GROUPS.find((candidate) => candidate.spellings.includes(spelling));
  return Boolean(group?.spellings.some((candidate) => makeRegionPattern(candidate).test(inputs)));
}

// Region claims need user input or helper facts; an empty context cannot refute them.
function checkUnsupportedRegions(body, inputs, context) {
  if (!inputs && !context.helper) {
    return [];
  }

  const helperRegions = context.helper?.facts?.regions ?? [];
  return findRegions(body)
    .filter(({ group, spelling }) => !inputSupportsRegion(spelling, inputs)
      && !helperSupportsRegion(group, helperRegions))
    .map(({ group, spelling }) => {
      const region = spelling || group.name;
      const ending = spelling?.endsWith(".") ? "" : ".";
      return createViolation(
        "unsupported_region",
        "warn",
        `Region not supported by the inputs: ${region}${ending}`,
      );
    });
}

// Crypto claims need matching input language or an explicit positive helper fact.
function checkUnsupportedCrypto(body, inputs, context) {
  if ((!inputs && !context.helper) || !CRYPTO_PATTERN.test(body)) {
    return [];
  }

  if (CRYPTO_PATTERN.test(inputs) || context.helper?.facts?.crypto === true) {
    return [];
  }

  return [createViolation(
    "unsupported_crypto",
    "warn",
    "Crypto claim is not supported by the inputs.",
  )];
}

// Each distinct phrase gets its own warning, as requested by the rule definition.
function checkAiTells(wholeEmail) {
  return AI_TELL_PHRASES
    .filter((phrase) => new RegExp(escapeRegExp(phrase), "iu").test(wholeEmail))
    .map((phrase) => createViolation(
      "ai_tell",
      "warn",
      `Avoid the phrase: ${phrase}.`,
    ));
}

export function checkFacts(email, context = {}) {
  const sentences = getBodySentences(email);
  const body = sentences.map(({ sentence }) => sentence).join(" ");
  const wholeEmail = renderEmail(email);
  const inputs = getInputs(context);

  return [
    ...checkUnsupportedNumbers(sentences, inputs),
    ...checkContactDetails(wholeEmail),
    ...checkUnsupportedRegions(body, inputs, context),
    ...checkUnsupportedCrypto(body, inputs, context),
    ...checkAiTells(wholeEmail),
  ];
}
