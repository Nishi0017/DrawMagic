import type { ShapeKind } from '../recognition/classify.ts'

export type Element = 'fire' | 'water' | 'wind' | 'earth' | 'neutral'
export type Form = 'projectile' | 'sphere' | 'beam' | 'barrier' | 'spear' | 'enhancement' | 'ward' |
  'burst' | 'vortex' | 'wave' | 'unknown'

interface Definition { name: string; form: Form }

export const elementalMagic = {
  fire: { name: '火球', form: 'sphere' },
  water: { name: '水球', form: 'sphere' },
  wind: { name: '風弾', form: 'projectile' },
  earth: { name: '岩弾', form: 'projectile' },
} satisfies Record<Exclude<Element, 'neutral'>, Definition>

const elementMarks: Partial<Record<ShapeKind, Exclude<Element, 'neutral'>>> = {
  'triangle-up': 'fire', droplet: 'water', wave: 'wind', diamond: 'earth',
}

export const elementForKind = (kind: ShapeKind) => elementMarks[kind]

const unknown = { name: '未知の魔力', form: 'unknown' } as const

export const neutralMagic: Partial<Record<ShapeKind, Definition>> & { unknown: Definition } = {
  dot: { name: '魔力弾', form: 'projectile' },
  line: { name: '魔力光線', form: 'beam' },
  circle: { name: '魔力球', form: 'sphere' },
  ellipse: { name: '圧縮魔力弾', form: 'projectile' },
  quadrilateral: { name: '魔力障壁', form: 'barrier' },
  'triangle-down': unknown,
  pentagon: { name: '魔力強化', form: 'enhancement' },
  hexagon: { name: '魔力結界', form: 'ward' },
  star: { name: '魔力爆発', form: 'burst' },
  spiral: { name: '魔力渦', form: 'vortex' },
  lightning: unknown,
  unknown,
}

export const elementNames: Record<Element, string> = {
  fire: '火', water: '水', wind: '風', earth: '土', neutral: '無属性',
}

export const formNames: Record<Form, string> = {
  projectile: '弾', sphere: '球', beam: '光線', barrier: '障壁', spear: '槍', enhancement: '強化',
  ward: '結界', burst: '爆発', vortex: '渦', wave: '波', unknown: '不明',
}
