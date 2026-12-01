import { FANTASTIC_PATTERN, firstWord } from "./text.js";

const PROHIBITED_DASHES_PATTERN = /[ \t]*[\u2014\u2015\u2013][ \t]*/gu;
const BANNED_OPENER_PATTERN = /^(?:Furthermore|Additionally)\b[,:]?\s*/iu;

function replaceDashes(text, appliedFixes) {
  return text.replace(PROHIBITED_DASHES_PATTERN, (match, offset, input) => {
    appliedFixes.add("Replace long dashes");
    const left = input[offset - 1] ?? "";
    const right = input[offset + match.length] ?? "";
    if (/\d/u.test(left) && /\d/u.test(right)) {
      return "-";
    }
    if (left === ",") {
      return " ";
    }
    if (/[\r\n]/u.test(right)) {
      return "";
    }
    if (!left || /[,.!?;:]/u.test(left) || !right || /[,.!?;:]/u.test(right)) {
      return "";
    }
    return ", ";
  });
}

function replaceFantastic(text, appliedFixes) {
  return text.replace(FANTASTIC_PATTERN, (match) => {
    appliedFixes.add("Replace fantastic");
    const replacement = match.toLowerCase() === "fantastically" ? "strongly" : "strong";
    return match[0] === match[0].toUpperCase()
      ? `${replacement[0].toUpperCase()}${replacement.slice(1)}`
      : replacement;
  });
}

function limitExclamationMarks(text, state, appliedFixes) {
  return text.replace(/!+/gu, (marks, offset, input) => {
    const next = input[offset + marks.length] ?? "";
    if (/[?.]/u.test(next)) {
      appliedFixes.add("Limit exclamation marks");
      return "";
    }
    state.exclamationCount += 1;
    if (state.exclamationCount === 1) {
      if (marks.length > 1) {
        appliedFixes.add("Limit exclamation marks");
      }
      return "!";
    }
    appliedFixes.add("Limit exclamation marks");
    return ".";
  });
}

function removeBannedOpener(text, appliedFixes, previousSentence, nextSentence) {
  if (!BANNED_OPENER_PATTERN.test(text)) {
    return text;
  }

  const remainder = text.replace(BANNED_OPENER_PATTERN, "");
  if (!remainder.trim()) {
    return text;
  }
  const newFirstWord = firstWord(remainder);
  if ((previousSentence && firstWord(previousSentence) === newFirstWord)
    || (nextSentence && firstWord(nextSentence) === newFirstWord)) {
    return text;
  }
  appliedFixes.add("Remove banned opener");
  return remainder.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
}

function cleanText(text = "", state, appliedFixes, previousSentence, nextSentence) {
  const withoutDashes = replaceDashes(text, appliedFixes);
  const withoutFantastic = replaceFantastic(withoutDashes, appliedFixes);
  const withLimitedExclamations = limitExclamationMarks(
    withoutFantastic,
    state,
    appliedFixes,
  );
  return removeBannedOpener(
    withLimitedExclamations,
    appliedFixes,
    previousSentence,
    nextSentence,
  );
}

export function applyMechanicalFixes(email) {
  const copiedEmail = {
    ...email,
    paragraphs: email.paragraphs.map((paragraph) => ({
      ...paragraph,
      sentences: [...paragraph.sentences],
    })),
  };
  const appliedFixes = new Set();
  const state = { exclamationCount: 0 };

  copiedEmail.greeting = cleanText(copiedEmail.greeting ?? "", state, appliedFixes);
  copiedEmail.paragraphs = copiedEmail.paragraphs.map((paragraph) => ({
    ...paragraph,
    sentences: paragraph.sentences.map((sentence, index, sentences) =>
      cleanText(sentence, state, appliedFixes, sentences[index - 1], sentences[index + 1])),
  }));
  copiedEmail.signoff = cleanText(copiedEmail.signoff ?? "", state, appliedFixes);

  return { email: copiedEmail, applied: [...appliedFixes] };
}
