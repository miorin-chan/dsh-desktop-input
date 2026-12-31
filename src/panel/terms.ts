import { resolveGlossaryAcronyms } from '@miorin/cs-ai-acronyms'
import { spacedAcronymsMorphism, type AcronymView, type Patch } from '@miorin/text-morphisms/core'
import { compileTerms, glossarySuggestionsMorphism, termKey, type EffectiveRule, type TermScan } from '@miorin/text-morphisms/glossary'

export type Suggestion = Patch & { to: string }

export function compileGlossary(rules: readonly EffectiveRule[], baseEnabled: boolean) {
  const terms = compileTerms(rules)
  // Keep a stable catalogue for the acronym trie. Both passes use the same original draft.
  let ranges: TermScan['ranges']
  const acronyms: AcronymView = {
    ...resolveGlossaryAcronyms(rules, { baseEnabled, layers: ['global'], keyOf: termKey, cycles: terms.cycles }),
    protectedRanges: () => ranges,
  }
  return (text: string) => {
    const scan = terms.scan(text)
    ranges = scan.ranges
    const words = glossarySuggestionsMorphism(text, {}, { resolveRef: () => scan })
    const spaced = spacedAcronymsMorphism(text, {}, { resolveRef: () => acronyms })
    return [...words.patches, ...spaced.patches].filter((p): p is Suggestion => p.to !== undefined)
      .sort((a, b) => a.start - b.start)
  }
}

/** Follow a caret through one ordered batch, including a caret inside a replacement. */
export function moveOffset(offset: number, changes: readonly Suggestion[]) {
  let shift = 0
  for (const { start, end, to } of changes) {
    if (offset <= start) break
    if (offset < end) return start + shift + to.length
    shift += to.length - (end - start)
  }
  return offset + shift
}

// An ignored occurrence may move when another word is edited. Never search for a
// similar occurrence in a changed span or suppress every match of the same rule.
export function moveIgnored(items: readonly Suggestion[], before: string, after: string, changes?: readonly Suggestion[]) {
  if (!items.length || before === after) return items
  if (changes) return items.map(item => {
    const start = moveOffset(item.start, changes)
    return { ...item, start, end: start + (item.end - item.start) }
  })
  let left = 0, right = 0
  const limit = Math.min(before.length, after.length)
  while (left < limit && before[left] === after[left]) left++
  while (left + right < limit && before.at(-1 - right) === after.at(-1 - right)) right++
  const shift = after.length - before.length
  return items.flatMap(item => {
    if (item.end <= left) return [item]
    if (item.start < before.length - right) return []
    return [{ ...item, start: item.start + shift, end: item.end + shift }]
  })
}
