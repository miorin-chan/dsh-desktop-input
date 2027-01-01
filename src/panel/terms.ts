import { resolveGlossaryAcronyms } from '@miorin/cs-ai-acronyms'
import type { GlossaryCandidatePatch } from '@miorin/dsh-voice-dictation'
import { spacedAcronymsMorphism, type AcronymView } from '@miorin/text-morphisms/core'
import { compileTerms, glossarySuggestionsMorphism, termKey, type EffectiveRule, type TermScan } from '@miorin/text-morphisms/glossary'

export function compileGlossary(rules: readonly EffectiveRule[], baseEnabled: boolean) {
  const terms = compileTerms(rules)
  // Keep a stable catalogue for the acronym trie. Both passes use the same original draft.
  let ranges: TermScan['ranges']
  const acronymRules = baseEnabled ? [{ from: 'dsh', to: 'DSH', source: 'base' as const }, ...rules] : rules
  const acronyms: AcronymView = {
    ...resolveGlossaryAcronyms(acronymRules, { baseEnabled, layers: ['global'], keyOf: termKey, cycles: terms.cycles }),
    protectedRanges: () => ranges,
  }
  return (text: string): GlossaryCandidatePatch[] => {
    const scan = terms.scan(text)
    ranges = scan.ranges
    const words = glossarySuggestionsMorphism(text, {}, { resolveRef: () => scan })
    const spaced = spacedAcronymsMorphism(text, {}, { resolveRef: () => acronyms })
    return [...words.patches, ...spaced.patches]
      .flatMap(({ start, end, to, preselect, meta }) => to === undefined ? [] : [{
        start,
        end,
        to,
        preselect: preselect !== false,
        source: meta?.source === 'global' ? 'global' : 'base',
        ...(meta?.ruleKey ? { muteKey: meta.ruleKey } : {}),
      }])
      .sort((a, b) => a.start - b.start)
  }
}
