const TYPE_ANGLES = {
  operator: {
    label: "an operator",
    igaming: "player questions about withdrawals, verification, promo eligibility, "
      + "and account access",
    neutral: "customer questions about withdrawals, verification, and account access",
  },
  payments: {
    label: "a payments company",
    igaming: "payout status and settlement questions",
    neutral: "payout status and settlement questions",
  },
  b2b: {
    label: "a B2B company",
    igaming: "client questions about integrations, configuration, and incidents",
    neutral: "client questions about integrations, configuration, and incidents",
  },
  supplier: {
    label: "a supplier",
    igaming: "client questions about integrations, configuration, and incidents",
    neutral: "client questions about integrations, configuration, and incidents",
  },
  platform: {
    label: "a platform company",
    igaming: "client questions about integrations, configuration, and incidents",
    neutral: "client questions about integrations, configuration, and incidents",
  },
  affiliate: {
    label: "an affiliate",
    igaming: "player and partner questions about offers, tracking, and payouts",
    neutral: "customer and partner questions about offers, tracking, and payouts",
  },
  risk: {
    label: "a risk company",
    igaming: "review queues where consistency and an audit trail matter",
    neutral: "review queues where consistency and an audit trail matter",
  },
  fraud: {
    label: "a fraud company",
    igaming: "review queues where consistency and an audit trail matter",
    neutral: "review queues where consistency and an audit trail matter",
  },
  data: {
    label: "a data company",
    igaming: "review queues where consistency and an audit trail matter",
    neutral: "review queues where consistency and an audit trail matter",
  },
  compliance: {
    label: "a compliance company",
    igaming: "review queues where consistency and an audit trail matter",
    neutral: "review queues where consistency and an audit trail matter",
  },
};

const SUPPORT_ANGLES = {
  high_volume: "a high share of repetitive tickets",
  mixed: "triage and agent assist for a mixed workload",
};

const KYC_ANGLE = "verification and document tickets that need auditable escalation";
const CRYPTO_ANGLE = "wallet, on-ramp, and payout-status questions";
const DESCRIPTION_PRECEDENCE =
  "If anything here conflicts with the user's description, follow the description.";

// At 0.8 and above, accept the helper as a source. Below 0.5, it is closer to a guess
// than a finding. The band between is plausible but unconfirmed.
export const TIERS = { HIGH: 0.8, MEDIUM: 0.5 };

const EMPTY_TEXT = "No research hints are available, so rely on the user's description. "
  + DESCRIPTION_PRECEDENCE;

export function confidenceTier(confidence) {
  if (confidence >= TIERS.HIGH) return "high";
  if (confidence >= TIERS.MEDIUM) return "medium";
  return "low";
}

function ownValue(table, key) {
  if (!Object.hasOwn(table, key)) return undefined;
  return table[key];
}

function typeFact(fields, tier) {
  const company = ownValue(TYPE_ANGLES, fields.companyType);
  if (!company || tier === "low") return null;

  if (tier === "high" && fields.vertical === "igaming") {
    return `They are ${company.label} in the iGaming space.`;
  }

  const hedge = tier === "medium" ? "likely " : "";
  return `They are ${hedge}${company.label}.`;
}

function supportFacts(fields, tier) {
  const facts = [];

  if (fields.supportMotion === "high_volume") {
    facts.push(tier === "high" ? "Support volume is high." : "Support volume is likely high.");
  }
  if (fields.supportMotion === "mixed") {
    const likelihood = tier === "high" ? "is" : "is likely";
    facts.push(`Support load ${likelihood} a mix of routine and complex cases.`);
  }
  if (fields.kycAmlIntensity === "high") {
    facts.push(tier === "high"
      ? "KYC and AML checks are heavy."
      : "KYC and AML checks are likely heavy.");
  }
  if (fields.isCryptoRelated === true) {
    facts.push(tier === "high"
      ? "Crypto payments are part of their business."
      : "Crypto payments may be part of their business.");
  }
  if (tier === "high" && fields.operatingRegions?.length) {
    facts.push(`Regions: ${fields.operatingRegions.join(", ")}.`);
  }

  return facts;
}

function anglePhrases(fields, tier) {
  const phrases = [];
  const gaming = tier !== "low" && fields.vertical === "igaming";
  const company = ownValue(TYPE_ANGLES, fields.companyType);
  if (company) phrases.push(gaming ? company.igaming : company.neutral);

  const support = ownValue(SUPPORT_ANGLES, fields.supportMotion);
  if (support) phrases.push(support);
  if (fields.kycAmlIntensity === "high") phrases.push(KYC_ANGLE);
  if (tier !== "low" && fields.isCryptoRelated === true) phrases.push(CRYPTO_ANGLE);

  return phrases;
}

function renderList(heading, items) {
  if (items.length === 0) return [];
  return [heading, ...items.map(item => `- ${item}`)];
}

function hasNonGamingVertical(fields) {
  return typeof fields.vertical === "string" && fields.vertical !== "igaming";
}

function factsFor(fields, tier) {
  return {
    regions: tier === "high" ? fields.operatingRegions ?? [] : [],
    crypto: (tier === "high" || tier === "medium")
      && fields.isCryptoRelated === true,
  };
}

function fallback(tier) {
  return { tier, text: EMPTY_TEXT, facts: { regions: [], crypto: false } };
}

export function buildConditioning(helperResult) {
  if (!helperResult || helperResult.status !== "ok" || !helperResult.fields) {
    return fallback("none");
  }

  const fields = helperResult.fields;
  const tier = confidenceTier(fields.confidence);
  const factItems = [];
  const companyFact = typeFact(fields, tier);
  if (companyFact) factItems.push(companyFact);
  if (tier !== "low") factItems.push(...supportFacts(fields, tier));

  const angles = anglePhrases(fields, tier);
  if (factItems.length === 0 && angles.length === 0) return fallback(tier);

  const lines = [];
  if (tier === "high") {
    lines.push(...renderList("Facts about this company. You may state these:", factItems));
    lines.push(...renderList("Support topics to lead with:", angles));
    lines.push("State only the facts listed above and do not extrapolate.");
  } else if (tier === "medium") {
    lines.push(...renderList(
      "Possible facts about this company. They are unconfirmed:",
      factItems,
    ));
    lines.push(...renderList("Support topics that teams like theirs often see:", angles));
    lines.push("Use these to shape the angle, and mention any of them only in hedged form.");
  } else {
    lines.push(...renderList("Support topics to consider leading with:", angles));
    lines.push(
      "Use these only to guide emphasis. Never state or imply them as facts about the company.",
    );
  }

  if (hasNonGamingVertical(fields)) {
    lines.push(
      "The description leads. Use only the industry terms found in the user's description.",
    );
  }
  lines.push(DESCRIPTION_PRECEDENCE);

  return { tier, text: lines.join("\n"), facts: factsFor(fields, tier) };
}
