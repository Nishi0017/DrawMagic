import type { MagicBehavior } from './behavior.ts'

export const deliveryNames = { projectile: '基本魔法弾', laser: 'レーザー', barrier: '障壁' }
export const effectNames = { blast: '爆発', suction: '吸引' }
export const aidNames = { homing: '追尾', penetration: '貫通', 'multi-shot': '多重発射' }
export const routeNames = { up: '上空', down: '地面', left: '左側', right: '右側' }
export const bonusNames = { power: '威力増幅', speed: '弾速強化', durability: '耐久強化' }
export const rejectionNames = {
  'ambiguous-owner': '対象となる属性紋や接続先が曖昧',
  'barrier-priority': '障壁を優先',
  'parallel-selected': '貫通レーザー用の平行線を優先',
  'trajectory-selected': '別の軌道線を採用',
  'same-ring': '同じ位置・半径の円を重複描画',
  'nonconcentric-ring': '採用した外周と同心でない',
  'ring-limit': '円の外周は最大3重',
  'shot-limit': '発射数の上限を超過',
  'same-role': '同じ種類の別の図形を採用',
  'connector-reserved': '図形間の接続線',
  'crossbar-reserved': '属性横線の候補のため形態指定から除外',
  'no-applicable-role': '配置や接続が適用条件を満たさない',
  'aid-limit': '補助効果の上限を超過',
}

export function magicPreview(behavior: MagicBehavior) {
  const canvas = document.createElement('canvas')
  canvas.width = 360
  canvas.height = 130
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', `軌道と発射位置の2Dプレビュー。発射数 ${behavior.shots.length}`)
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const x = 180, y = 65, extent = 30
  ctx.fillStyle = '#251d2b'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#665467'
  ctx.setLineDash([3, 4])
  ctx.beginPath()
  ctx.moveTo(x - 115, y)
  ctx.lineTo(x + 115, y)
  ctx.moveTo(x, 10)
  ctx.lineTo(x, 120)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.lineWidth = 2
  if (behavior.delivery === 'barrier') {
    ctx.strokeStyle = '#e7bb84'
    ctx.strokeRect(x - 27, y - 25, 54, 50)
    return canvas
  }
  const path = behavior.trajectory
  const homing = behavior.homingTrajectory
  for (const shot of behavior.shots) {
    const sx = x + extent * shot.position.x, sy = y + extent * shot.position.y
    for (const candidate of [...(path ? [path] : []), ...(homing && homing !== path && homing.sourceShapeId !== path?.sourceShapeId ? [homing] : [])]) {
      ctx.strokeStyle = candidate === homing ? '#8cddc6' : '#e7bb84'
      ctx.beginPath()
      ctx.moveTo(sx, sy)
      const length = 18 + 14 * Math.min(1, candidate.normalizedLength)
      for (const point of candidate.curve) ctx.lineTo(sx + point.x * length, sy + point.y * length)
      const tip = candidate.curve.at(-1)!
      const before = candidate.curve.at(-2)!
      const angle = Math.atan2(tip.y - before.y, tip.x - before.x)
      const tx = sx + tip.x * length, ty = sy + tip.y * length
      ctx.moveTo(tx - 7 * Math.cos(angle - 0.5), ty - 7 * Math.sin(angle - 0.5))
      ctx.lineTo(tx, ty)
      ctx.lineTo(tx - 7 * Math.cos(angle + 0.5), ty - 7 * Math.sin(angle + 0.5))
      ctx.stroke()
    }
    ctx.fillStyle = '#fff0cf'
    ctx.beginPath()
    ctx.arc(sx, sy, 3 + (shot.relativeSize ?? 0.2) * 8, 0, Math.PI * 2)
    ctx.fill()
  }
  return canvas
}
