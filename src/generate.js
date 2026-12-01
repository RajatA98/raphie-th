import OpenAI from "openai";
import { applyMechanicalFixes } from "./fix.js";
import { renderEmail } from "./render.js";
import { validateEmail } from "./validate.js";
import { buildRepairInput, buildUserInput, loadGuidelines } from "./prompt.js";
import { greetingFor, signoffFor } from "./input.js";

export const DEFAULT_MODEL = "gpt-6.1-terra";
export const EMAIL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["paragraphs"],
  properties: {
    paragraphs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sentences"],
        properties: { sentences: { type: "array", items: { type: "string" } } },
      },
    },
  },
};

const MAX_BLOCK_REPAIRS = 2;
const RESPONSE_SHAPE_ERROR = "OpenAI returned a response with an invalid shape.";
const BODY_SHAPE_ERROR = "OpenAI returned an email body with an invalid shape.";

function friendlyError(error) {
  // The timeout class is a subclass of the connection class, so it is checked first.
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return "The OpenAI request timed out. Try again.";
  }
  if (error instanceof OpenAI.APIConnectionError) {
    return "Could not connect to OpenAI. Check your connection.";
  }
  if (error?.status === 401) return "OpenAI rejected the API key. Check OPENAI_API_KEY.";
  if (error?.status === 429) return "OpenAI is rate limiting requests. Try again shortly.";
  return "Email generation failed. Check your OpenAI configuration and try again.";
}

// Reasoning items have no content, so a missing content field is allowed.
function hasValidShape(response) {
  if (!response || typeof response !== "object") return false;
  if (!Array.isArray(response.output)) return false;
  if (typeof response.output_text !== "string") return false;
  return response.output.every(item => item?.content === undefined || Array.isArray(item.content));
}

function isRefusal(response) {
  return response.output.some(item =>
    item?.content?.some(content => content?.type === "refusal"));
}

function cleanParagraph(paragraph) {
  const items = Array.isArray(paragraph?.sentences) ? paragraph.sentences : [];
  const sentences = items
    .filter(sentence => typeof sentence === "string")
    .map(sentence => sentence.trim())
    .filter(sentence => sentence.length > 0);
  return { sentences };
}

function parseBody(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: "OpenAI returned a response that was not valid JSON." };
  }
  if (!body || !Array.isArray(body.paragraphs)) return { error: BODY_SHAPE_ERROR };

  // Empty items are dropped, never padded, so numbering matches the validator.
  const paragraphs = body.paragraphs
    .map(cleanParagraph)
    .filter(paragraph => paragraph.sentences.length > 0);
  return { email: { paragraphs } };
}

function parseDraft(response) {
  if (!hasValidShape(response)) return { error: RESPONSE_SHAPE_ERROR };
  if (response.status === "incomplete") return { error: "OpenAI returned an incomplete response." };
  if (isRefusal(response)) return { error: "OpenAI declined to write this email." };
  return parseBody(response.output_text);
}

function requestBody(session, input) {
  return {
    model: session.model,
    reasoning: { effort: "low" },
    instructions: session.instructions,
    input,
    text: {
      verbosity: "low",
      format: { type: "json_schema", name: "email_body", strict: true, schema: EMAIL_SCHEMA },
    },
  };
}

// Only the network call sits inside try, so a bad response is never called a network error.
async function requestDraft(session, input) {
  let response;
  try {
    const body = requestBody(session, input);
    response = await session.client.responses.create(body, { signal: session.signal });
  } catch (error) {
    return { error: friendlyError(error) };
  }
  return parseDraft(response);
}

function completeEmail(context, body) {
  return {
    greeting: greetingFor(context.recipientName),
    paragraphs: body.paragraphs,
    signoff: signoffFor(context.tone),
  };
}

// Every validation gets the next round number.
function check(session, email) {
  session.round += 1;
  const result = validateEmail(email, session.context);
  session.onProgress?.({ round: session.round, blocks: result.blocks, warnings: result.warnings });
  return { email, blocks: result.blocks, warnings: result.warnings };
}

function report(session, note) {
  session.onProgress?.({ round: session.round, note });
}

// The greeting and sign-off are written by code, so the model cannot fix a block there.
// Checking the body alone tells us whether a model repair can help.
function bodyHasBlocks(draft, context) {
  const bodyOnly = { greeting: "", paragraphs: draft.email.paragraphs, signoff: "" };
  return validateEmail(bodyOnly, context).blocks.length > 0;
}

function canRepairBlocks(session, draft) {
  if (draft.blocks.length === 0) return false;
  if (session.repairs >= MAX_BLOCK_REPAIRS) return false;
  return bodyHasBlocks(draft, session.context);
}

async function repairBlocks(session, draft) {
  let current = draft;
  while (canRepairBlocks(session, current)) {
    session.repairs += 1;
    const input = buildRepairInput(session.context, current.email, current.blocks);
    const result = await requestDraft(session, input);
    if (result.error) return { error: result.error, blocks: current.blocks };
    current = check(session, completeEmail(session.context, result.email));
  }
  return current;
}

function applyFixes(session, draft) {
  if (draft.blocks.length === 0) return draft;
  return check(session, applyMechanicalFixes(draft.email).email);
}

// The warning repair is optional: on any failure the valid draft is kept.
async function tryWarningRepair(session, draft) {
  if (draft.warnings.length === 0) return draft;
  session.repairs += 1;
  const input = buildRepairInput(session.context, draft.email, draft.warnings);
  const result = await requestDraft(session, input);
  if (result.error) {
    report(session, `warning repair discarded: ${result.error}`);
    return draft;
  }
  const candidate = check(session, completeEmail(session.context, result.email));
  if (candidate.blocks.length > 0 || candidate.warnings.length > draft.warnings.length) {
    report(session, "warning repair discarded");
    return draft;
  }
  return candidate;
}

function failure(error, repairs, blocks) {
  return { ok: false, error, ...(blocks ? { blocks } : {}), repairs };
}

function createSession(context, options) {
  return {
    context,
    client: options.client,
    model: options.model ?? DEFAULT_MODEL,
    instructions: loadGuidelines(context.tone),
    signal: options.signal,
    onProgress: options.onProgress,
    round: 0,
    repairs: 0,
  };
}

export async function generateEmail(context, options = {}) {
  if (!options.client?.responses?.create) {
    return failure("OpenAI client is unavailable.", 0);
  }
  const session = createSession(context, options);

  const first = await requestDraft(session, buildUserInput(context));
  if (first.error) return failure(first.error, session.repairs);

  const drafted = check(session, completeEmail(context, first.email));
  const repaired = await repairBlocks(session, drafted);
  if (repaired.error) return failure(repaired.error, session.repairs, repaired.blocks);

  const fixed = applyFixes(session, repaired);
  if (fixed.blocks.length > 0) {
    const message = "The email still violates required output rules.";
    return failure(message, session.repairs, fixed.blocks);
  }

  const final = await tryWarningRepair(session, fixed);
  return {
    ok: true,
    email: final.email,
    text: renderEmail(final.email),
    repairs: session.repairs,
    warnings: final.warnings,
    model: session.model,
  };
}
