import type { ShapeKind } from '../recognition/classify.ts'

export type BaseElement = 'fire' | 'water' | 'wind' | 'earth'
export type FusionElement = keyof typeof fusionMagic
export type EvolvedElement = (typeof evolvedMagic)[BaseElement][number]['element']
export type Element = BaseElement | FusionElement | EvolvedElement | 'neutral'
export type Form = 'projectile' | 'sphere' | 'beam' | 'barrier' | 'spear' | 'enhancement' | 'ward' |
  'burst' | 'vortex' | 'wave' | 'unknown'

interface Definition { name: string; form: Form }

export const elementalMagic = {
  fire: { name: '火球', form: 'sphere' },
  water: { name: '水球', form: 'sphere' },
  wind: { name: '風弾', form: 'projectile' },
  earth: { name: '岩弾', form: 'projectile' },
} satisfies Record<BaseElement, Definition>

export const evolvedMagic = {
  fire: [{ element: 'flame', name: '炎' }, { element: 'inferno', name: '獄炎' }],
  water: [{ element: 'torrent', name: '激流' }, { element: 'tsunami', name: '海嘯' }],
  wind: [{ element: 'gale', name: '疾風' }, { element: 'tempest', name: '暴風' }],
  earth: [{ element: 'boulder', name: '岩石' }, { element: 'terra', name: '大地' }],
} as const satisfies Record<BaseElement, readonly [{ element: string; name: string }, { element: string; name: string }]>

export const fusionMagic = {
  steam: { name: '蒸気', form: 'projectile', glow: ['#fff8ee'] },
  lightning: { name: '雷', form: 'projectile', glow: ['#ffe268', '#be85ff'] },
  lava: { name: '溶岩', form: 'projectile', glow: ['#ff7139'] },
  ice: { name: '氷', form: 'projectile', glow: ['#8bdefe'] },
  plant: { name: '植物', form: 'projectile', glow: ['#78d875'] },
  sand: { name: '砂', form: 'projectile', glow: ['#e8bd57'] },
} as const satisfies Record<string, Definition & { glow: readonly string[] }>

const elementMarks: Partial<Record<ShapeKind, BaseElement>> = {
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
  flame: '炎', inferno: '獄炎', torrent: '激流', tsunami: '海嘯',
  gale: '疾風', tempest: '暴風', boulder: '岩石', terra: '大地',
  steam: '蒸気', lightning: '雷', lava: '溶岩', ice: '氷', plant: '植物', sand: '砂',
}

export const formNames: Record<Form, string> = {
  projectile: '弾', sphere: '球', beam: '光線', barrier: '障壁', spear: '槍', enhancement: '強化',
  ward: '結界', burst: '爆発', vortex: '渦', wave: '波', unknown: '不明',
}
