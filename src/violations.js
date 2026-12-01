import { splitSentences } from "./text.js";

export function getBodySentences(email) {
  return email.paragraphs.flatMap((paragraph, paragraphIndex) =>
    paragraph.sentences.filter((item) => item.trim()).flatMap((item, sentenceIndex) =>
      splitSentences(item).map((sentence) => ({
        sentence,
        paragraph: paragraphIndex + 1,
        sentenceNumber: sentenceIndex + 1,
      }))));
}

export function createViolation(rule, severity, message, location) {
  return {
    rule,
    severity,
    message,
    ...(location ? {
      paragraph: location.paragraph,
      sentence: location.sentenceNumber,
    } : {}),
  };
}
