import { splitSentences } from "./text.js";

function renderParagraph(paragraph) {
  return paragraph.sentences.join(" ");
}

export function renderEmail(email) {
  const body = (email.paragraphs ?? []).map(renderParagraph).join("\n\n");
  return [email.greeting ?? "", body, email.signoff ?? ""]
    .filter((section, index) => section || index === 1)
    .join("\n\n");
}

function findFirstContentLine(lines) {
  return lines.findIndex((line) => line.trim());
}

function findSignoff(lines, startIndex) {
  let lastContentIndex = lines.length - 1;

  while (lastContentIndex >= startIndex && !lines[lastContentIndex].trim()) {
    lastContentIndex -= 1;
  }

  let firstSignoffIndex = lastContentIndex;
  while (firstSignoffIndex >= startIndex && lines[firstSignoffIndex].trim()) {
    firstSignoffIndex -= 1;
  }

  const signoffLines = lines
    .slice(firstSignoffIndex + 1, lastContentIndex + 1)
    .map((line) => line.trim());
  const isSignoff = signoffLines.length > 0
    && signoffLines.length <= 3
    && signoffLines.every((line) => line.length <= 40)
    && signoffLines[0].endsWith(",");

  return isSignoff
    ? { signoff: signoffLines.join("\n"), bodyEnd: firstSignoffIndex }
    : { signoff: "", bodyEnd: lines.length };
}

export function parseEmailText(text) {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return { greeting: "", paragraphs: [], signoff: "" };
  }

  const lines = trimmedText.split(/\r?\n/u);
  let bodyStart = findFirstContentLine(lines);
  let greeting = "";

  if (bodyStart !== -1 && lines[bodyStart].trim().endsWith(",")) {
    greeting = lines[bodyStart].trim();
    bodyStart += 1;
  }

  while (bodyStart < lines.length && !lines[bodyStart].trim()) {
    bodyStart += 1;
  }

  const { signoff, bodyEnd } = findSignoff(lines, bodyStart);
  const bodyText = lines.slice(bodyStart, bodyEnd).join("\n").trim();
  const paragraphs = bodyText
    ? bodyText.split(/\n\s*\n/u).map((paragraph) => ({
      sentences: splitSentences(paragraph.replace(/\s*\n\s*/gu, " ")),
    }))
    : [];

  return { greeting, paragraphs, signoff };
}
