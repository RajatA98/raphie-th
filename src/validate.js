import { checkFacts } from "./factcheck.js";
import { renderEmail } from "./render.js";
import { countWords, firstWord, FANTASTIC_PATTERN } from "./text.js";
import { createViolation, getBodySentences } from "./violations.js";

// This is the hard body-sentence ceiling from the brief.
const WORD_LIMIT = 30;
// These sentence openers are banned because they make copy sound formulaic.
const BANNED_OPENERS = ["furthermore", "additionally"];
// These words make a valid final ask a question about a real conversation.
const CALL_ASK_WORDS = ["call", "chat", "conversation", "meeting", "meet", "connect"];
// Each theme corresponds to one required part of Raphie's value proposition.
const VALUE_THEMES = [
  { name: "automation", pattern: /automat/iu },
  { name: "resolution speed", pattern: /resolution|handle time|faster|speed/iu },
  { name: "repetitive tickets", pattern: /ticket|deflect|repetitive|repeat/iu },
  { name: "agent help", pattern: /agent/iu },
];
// Common words are ignored so description grounding uses company-specific terms.
const DESCRIPTION_STOPWORDS = new Set(`
  that this with from they them your have about into their will what when where
  which would could should there these those company support and the for are
  its our their than then have has were been being from with into over under
`.trim().split(/\s+/u));
// The expected sign-off text is centralized because tone matching is exact here.
const SIGN_OFFS = { direct: "Best,", warm: "Warm regards," };
// Only these Unicode dash code points are prohibited by the output rules.
const PROHIBITED_DASH_PATTERN = /[\u2014\u2015\u2013]/u;
const EXCLAMATION_PATTERN = /!/gu;
const PLEASANTRY_PATTERN = /\b(hope|trust)\b.*\b(well|week|day)\b/iu;

export const RULE_IDS = [
  "em_dash",
  "fantastic",
  "exclamation_marks",
  "banned_opener",
  "repeated_opener",
  "sentence_length",
  "company_name",
  "call_ask",
  "contact_details",
  "unsupported_number",
  "tone_opener",
  "signoff",
  "value_proposition",
  "description_grounding",
  "unsupported_region",
  "unsupported_crypto",
  "ai_tell",
];

// The brief bans three dash characters throughout the rendered email.
function checkEmDashes(email, sentences) {
  const violations = sentences
    .filter(({ sentence }) => PROHIBITED_DASH_PATTERN.test(sentence))
    .map((location) => createViolation(
      "em_dash",
      "block",
      "Contains a prohibited dash.",
      location,
    ));
  const outsideBody = `${email.greeting} ${email.signoff}`;

  if (PROHIBITED_DASH_PATTERN.test(outsideBody)) {
    violations.push(createViolation("em_dash", "block", "Contains a prohibited dash."));
  }

  return violations;
}

// The brief bans the word fantastic in any part of the email.
function checkFantastic(wholeEmail) {
  return FANTASTIC_PATTERN.test(wholeEmail)
    ? [createViolation("fantastic", "block", "Contains the word fantastic.")]
    : [];
}

// The brief permits at most one exclamation mark in the whole rendered email.
function checkExclamationMarks(wholeEmail) {
  const count = wholeEmail.match(EXCLAMATION_PATTERN)?.length ?? 0;
  return count > 1
    ? [createViolation(
      "exclamation_marks",
      "block",
      `Found ${count} exclamation marks (limit 1).`,
    )]
    : [];
}

// Every body sentence must avoid the brief's two banned opening words.
function checkBannedOpeners(sentences) {
  return sentences
    .filter(({ sentence }) => BANNED_OPENERS.includes(firstWord(sentence)))
    .map((location) => createViolation(
      "banned_opener",
      "block",
      "Sentence starts with a banned opener.",
      location,
    ));
}

// Consecutive body sentences include paragraph boundaries, as the brief specifies.
function checkRepeatedOpeners(sentences) {
  const violations = [];

  for (let sentenceIndex = 1; sentenceIndex < sentences.length; sentenceIndex += 1) {
    const currentSentence = sentences[sentenceIndex];
    const previousSentence = sentences[sentenceIndex - 1];
    const currentFirstWord = firstWord(currentSentence.sentence);

    if (currentFirstWord && currentFirstWord === firstWord(previousSentence.sentence)) {
      violations.push(createViolation(
        "repeated_opener",
        "block",
        `Consecutive sentences start with "${currentFirstWord}".`,
        currentSentence,
      ));
    }
  }

  return violations;
}

// The body sentence limit is 30 words, and the violation reports the exact count.
function checkSentenceLength(sentences) {
  return sentences.flatMap((location) => {
    const wordCount = countWords(location.sentence);
    return wordCount > WORD_LIMIT
      ? [createViolation(
        "sentence_length",
        "block",
        `${wordCount} words (limit ${WORD_LIMIT}).`,
        location,
      )]
      : [];
  });
}

// The company must appear in the body, compared without case sensitivity.
function checkCompanyName(body, context) {
  if (!context.companyName
    || body.toLowerCase().includes(context.companyName.toLowerCase())) {
    return [];
  }

  return [createViolation("company_name", "block", "Company name is missing from the body.")];
}

// The final body sentence must ask a question and mention the call or meeting.
function checkCallAsk(sentences) {
  const lastSentence = sentences.at(-1);
  const callAskPattern = new RegExp(`\\b(?:${CALL_ASK_WORDS.join("|")})\\b`, "iu");

  if (lastSentence
    && lastSentence.sentence.trim().endsWith("?")
    && callAskPattern.test(lastSentence.sentence)) {
    return [];
  }

  return [createViolation(
    "call_ask",
    "block",
    "Final body sentence must ask about a call, chat, conversation, meeting, or connection.",
    lastSentence,
  )];
}

// The tone guides the opening line, but this remains a warning rather than a block.
function checkToneOpener(sentences, context) {
  if (!context.tone || !sentences.length) {
    return [];
  }

  const startsWithPleasantry = PLEASANTRY_PATTERN.test(sentences[0].sentence);
  const shouldStartWithPleasantry = context.tone === "warm";
  if (startsWithPleasantry === shouldStartWithPleasantry) {
    return [];
  }

  const message = shouldStartWithPleasantry
    ? "Warm tone should open with a brief pleasantry."
    : "Direct tone should skip pleasantries.";
  return [createViolation("tone_opener", "warn", message, sentences[0])];
}

// When a sign-off is present, it should match the selected tone.
function checkSignoff(email, context) {
  const expectedSignoff = Object.hasOwn(SIGN_OFFS, context.tone)
    ? SIGN_OFFS[context.tone]
    : "";
  if (!expectedSignoff || !email.signoff || email.signoff.startsWith(expectedSignoff)) {
    return [];
  }

  return [createViolation(
    "signoff",
    "warn",
    `Sign-off does not match ${context.tone} tone.`,
  )];
}

// The body should mention at least three of the four value themes in the brief.
function checkValueProposition(body) {
  const missingThemes = VALUE_THEMES
    .filter(({ pattern }) => !pattern.test(body))
    .map(({ name }) => name);
  if (missingThemes.length <= 1) {
    return [];
  }

  return [createViolation(
    "value_proposition",
    "warn",
    `Missing value themes: ${missingThemes.join(", ")}.`,
  )];
}

// Description grounding uses four-letter terms and a five-letter prefix match.
function checkDescriptionGrounding(body, context) {
  if (!context.description) {
    return [];
  }

  const keyTerms = context.description.toLowerCase().match(/[a-z]{4,}/gu)
    ?.filter((word) => !DESCRIPTION_STOPWORDS.has(word)) ?? [];
  const bodyText = body.toLowerCase();
  const hasGrounding = keyTerms.some((word) => bodyText.includes(word.slice(0, 5)));

  return keyTerms.length === 0 || hasGrounding
    ? []
    : [createViolation(
      "description_grounding",
      "warn",
      "Body does not reflect a key term from the description.",
    )];
}

export function validateEmail(email, context = {}) {
  const sentences = getBodySentences(email);
  const body = sentences.map(({ sentence }) => sentence).join(" ");
  const wholeEmail = renderEmail(email);
  const violations = [
    ...checkEmDashes(email, sentences),
    ...checkFantastic(wholeEmail),
    ...checkExclamationMarks(wholeEmail),
    ...checkBannedOpeners(sentences),
    ...checkRepeatedOpeners(sentences),
    ...checkSentenceLength(sentences),
    ...checkCompanyName(body, context),
    ...checkCallAsk(sentences),
    ...checkToneOpener(sentences, context),
    ...checkSignoff(email, context),
    ...checkValueProposition(body),
    ...checkDescriptionGrounding(body, context),
    ...checkFacts(email, context),
  ];

  return {
    blocks: violations.filter((violation) => violation.severity === "block"),
    warnings: violations.filter((violation) => violation.severity === "warn"),
  };
}
