const SMALL_TALK =
  /^(?:hi|hello|hey|thanks?|thank you|thx|ok(?:ay)?|great|perfect|cool|bye|goodbye|good (?:morning|afternoon|evening)|a lot|so much|very much|there|docupilot|bonjour|bonsoir|salut|merci|beaucoup|super|parfait|au revoir|مرحبا|شكرا|السلام عليكم|[\s!.,])+$/iu;

export const isSmallTalk = (message: string) => message.length <= 60 && SMALL_TALK.test(message.trim());

const REFERS_BACK = new Set(
  (
    "it its that this these those they them their one ones former latter same above instead other others second first " +
    "ce cet cette ces cela ça celui celle ceux celles il elle ils elles lui leur en y même autre " +
    "ذلك تلك هذا هذه هو هي"
  ).split(" "),
);
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

/** Does the message lean on the conversation, as "and how is that different?" does? */
export function refersBack(message: string): boolean {
  const w = words(message);
  return w.length <= 4 || /^(and|but|so|what about|how about|et|mais|donc|و)\b/iu.test(message.trim()) || w.some((x) => REFERS_BACK.has(x));
}

/**
 * Accept a rewritten question only if it keeps what the user said. Small models
 * sometimes answer with the previous question instead of the new one.
 */
export function keepsMeaning(original: string, rewritten: string): boolean {
  const key = words(original).filter((w) => w.length >= 5 && !REFERS_BACK.has(w));
  if (!key.length) return true;
  const kept = new Set(words(rewritten));
  return key.filter((w) => kept.has(w)).length / key.length >= 0.6;
}
