import { palette } from '../casting/settings.ts'
import type { BasicMagic } from '../magic/generate.ts'

export function peelColors(spells: readonly Pick<BasicMagic, 'element' | 'combat'>[]) {
  const colors = [...new Set(spells.filter(spell => spell.combat.activation.success).map(spell => palette[spell.element].hue))]
  if (!colors.length) return
  return { left: colors[0], right: colors.at(-1)! }
}
