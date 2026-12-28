import type { QuestionKind } from "./question"

/** The first rule that fits wins, so the more telling words come first. */
const rules: readonly (readonly [RegExp, QuestionKind])[] = [
  [/\be-?mail\b/i, "email"],
  [/\b(photo|picture|upload|attach|file|document|cv|resume|résumé)s?\b/i, "file"],
  [/^(i agree|i accept|tell me (about|when)|keep me|send me|sign me up|yes,)/i, "agreement"],
  [/\b(which|what) (days|dates|times|ones|saturdays|sundays|of these)\b|\ball that apply\b/i, "severalChoices"],
  [/\bwhen\b|\b(date|day|birthday)\b/i, "date"],
  [/\bhow (many|old|much does|much is|long|far)\b|\bnumber of\b/i, "number"],
  [/\bhow (was|were|did|much do you|happy|satisfied|likely)\b|\brate\b/i, "rating"],
  [/\b(which|what kind|what type|what size|pick|choose)\b/i, "oneChoice"],
  [/\b(why|describe|explain|comments?|feedback|anything else|better|tell us|wrong|details|message)\b/i, "longText"]
]

/** Guesses a question's kind from its words. The person making the form can pick another. */
export function guessKind(title: string): QuestionKind {
  return rules.find(([words]) => words.test(title))?.[1] ?? "shortText"
}

/** The questions in a pasted list, one on each line, without the bullets or numbers in front of them. */
export function readList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
}
