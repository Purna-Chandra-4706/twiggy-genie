/**
 * lib/confirmation-guardrail.ts
 *
 * Pure server-side confirmation checks for Genie's place_order flow.
 * Ensures:
 *  - place_order is never called in the same user turn as preview_order
 *    (across ALL tool-calling rounds, not just a single round).
 *  - The LATEST user message must be an explicit confirmation (negations
 *    like "no", "don't", or conditional edits like "ok, but change..." fail).
 *  - Orders above ₹2,000 require a SECOND explicit confirmation message
 *    sent after a high-value warning message from the assistant.
 */

export interface GuardrailMessage {
  role: "user" | "assistant";
  content: string;
}

const DISQUALIFYING_RE =
  /\b(no|nope|nah|don't|dont|do not|cancel|stop|wait|hold on|not yet|never\s*mind|abort|but|however|instead|change|swap|remove|replace|edit|make it|actually|except|unless|nahi|nahin|mat|mat\s+karo|ruko|ruk\s+jao|band\s+karo|rehne\s+do|badlo|badal|alag|lekin|par|baad\s+mein)\b/i;

const EXPLICIT_CONFIRM_RE =
  /\b(yes|yeah|yep|yup|confirm(?:ed)?|go ahead|proceed|place\s+(?:the\s+|my\s+)?order|place\s+it|book\s+it|order\s+it|sure|ok(?:ay)?|haan|haanji|ha|ji\s+haan|theek\s+hai|kar\s+do|order\s+kar\s+do|bhej\s+do)\b/i;

const PREVIEW_TEXT_RE =
  /(preview|confirm|₹|total|eta|address)/i;

const HIGH_VALUE_WARNING_RE =
  /(2[,.]?000|high[- ]?value|second\s+(?:time|confirm)|extra\s+confirm|above\s+₹?\s*2[,.]?000|over\s+₹?\s*2[,.]?000)/i;

/**
 * Returns true only when a user message is an unambiguous confirmation
 * with no negation, question, or conditional edit attached.
 */
export function isExplicitConfirmationMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.includes("?")) return false;
  if (DISQUALIFYING_RE.test(trimmed)) return false;
  return EXPLICIT_CONFIRM_RE.test(trimmed);
}

/**
 * Checks whether place_order is allowed on this turn and whether
 * confirm_high_value=true may be forwarded to the commerce layer.
 */
export function evaluatePlaceOrderGuardrail(
  messages: GuardrailMessage[],
  options: {
    previewCalledThisTurn: boolean;
    wantsHighValueConfirm: boolean;
  }
): {
  allowed: boolean;
  allowHighValueFlag: boolean;
  code?: string;
  error?: string;
} {
  // Rule 1: Never allow place_order in the same user turn as preview_order
  // (enforced across ALL tool rounds of the turn).
  if (options.previewCalledThisTurn) {
    return {
      allowed: false,
      allowHighValueFlag: false,
      code: "CONFIRM_IN_NEXT_TURN",
      error:
        "You must show the order preview and wait for the user to say yes in a later message before placing the order.",
    };
  }

  // Find latest user message index
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }

  if (lastUserIdx < 0 || !isExplicitConfirmationMessage(messages[lastUserIdx].content)) {
    return {
      allowed: false,
      allowHighValueFlag: false,
      code: "EXPLICIT_CONFIRMATION_REQUIRED",
      error:
        "Cannot place order: the latest user message is not an explicit confirmation ('yes'). Wait for the user to confirm.",
    };
  }

  // Rule 2: A preview must have been shown by the assistant BEFORE the latest user message
  let previewAssistantIdx = -1;
  for (let i = lastUserIdx - 1; i >= 0; i--) {
    if (messages[i].role === "assistant" && PREVIEW_TEXT_RE.test(messages[i].content)) {
      previewAssistantIdx = i;
      break;
    }
  }

  if (previewAssistantIdx < 0) {
    return {
      allowed: false,
      allowHighValueFlag: false,
      code: "PREVIEW_BEFORE_CONFIRM_REQUIRED",
      error:
        "Cannot place order before showing an order preview to the user and waiting for their reply.",
    };
  }

  // Rule 3: For high-value confirmation (> ₹2,000), require:
  //   - Assistant warned about high value immediately before the latest user message
  //   - A separate earlier explicit confirmation message existed BEFORE that warning
  //     (i.e. two distinct "yes" turns after the preview was shown).
  let allowHighValueFlag = false;
  if (options.wantsHighValueConfirm) {
    const prevAssistant = messages[lastUserIdx - 1];
    const assistantWarnedBeforeLatest =
      prevAssistant?.role === "assistant" &&
      HIGH_VALUE_WARNING_RE.test(prevAssistant.content);

    let hasEarlierConfirmationAfterPreview = false;
    if (assistantWarnedBeforeLatest) {
      for (let i = lastUserIdx - 2; i >= 0; i--) {
        if (messages[i].role === "user") {
          if (isExplicitConfirmationMessage(messages[i].content)) {
            // Confirm there was an assistant preview/message before this earlier yes too
            const hasAssistantBeforeEarlierYes = messages
              .slice(0, i)
              .some((m) => m.role === "assistant" && PREVIEW_TEXT_RE.test(m.content));
            if (hasAssistantBeforeEarlierYes) {
              hasEarlierConfirmationAfterPreview = true;
            }
          }
          break;
        }
      }
    }

    allowHighValueFlag =
      assistantWarnedBeforeLatest && hasEarlierConfirmationAfterPreview;
  }

  return {
    allowed: true,
    allowHighValueFlag,
  };
}
