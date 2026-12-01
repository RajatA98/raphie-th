const ABBREVIATION_AT_END = /\b(?:Mr|Mrs|Ms|Dr|e\.g|i\.e|vs|etc)\.$/iu;
const TITLE_ABBREVIATION_AT_END = /\b(?:Mr|Mrs|Ms|Dr)\.$/iu;
const STRIP_EDGE_PUNCTUATION = /^[\p{P}\p{S}“”‘’]+|[\p{P}\p{S}“”‘’]+$/gu;
export const FANTASTIC_PATTERN = /\bfantastic(?:ally)?\b/iu;

export function countWords(sentence) {
  const trimmedSentence = sentence.trim();
  return trimmedSentence ? trimmedSentence.split(/\s+/u).length : 0;
}

export function firstWord(sentence) {
  const [token = ""] = sentence.trim().split(/\s+/u);
  return token.replace(STRIP_EDGE_PUNCTUATION, "").toLowerCase();
}

export function splitSentences(text) {
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  const segments = [...segmenter.segment(text)]
    .map(({ segment }) => segment.trim())
    .filter(Boolean);
  const sentences = [];

  for (const segment of segments) {
    const previousSentence = sentences.at(-1);
    const previousEndsWithAbbreviation = previousSentence
      && ABBREVIATION_AT_END.test(previousSentence);
    const followsAbbreviation = previousEndsWithAbbreviation
      && (/^[a-z]/u.test(segment) || TITLE_ABBREVIATION_AT_END.test(previousSentence));

    if (followsAbbreviation) {
      sentences[sentences.length - 1] += ` ${segment}`;
    } else {
      sentences.push(segment);
    }
  }

  return sentences;
}
