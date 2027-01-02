import { setupElementGlow } from '../parchment/element-glow.ts'
import { canvasSize } from '../canvas-size.ts'
import { fitSheet, type Sheet } from '../parchment/sheet.ts'
import type { Shape } from './recognize.ts'
import type { ShapeKind } from './classify.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import type { Point } from './geometry.ts'
import { combatSettings } from '../magic/combat-settings.ts'
import { createAnalysisQueue } from '../magic/analysis-queue.ts'
import { elementNames, formNames } from '../magic/definitions.ts'
import { aidNames, bonusNames, deliveryNames, effectNames, magicPreview, rejectionNames, routeNames } from '../magic/preview.ts'
import type { AnalysisResult } from './protocol.ts'
import type { MagicEvaluation } from '../evaluation/evaluate.ts'
import type { Metric } from '../evaluation/shape-quality.ts'

const metrics: Record<Metric, string> = {
  roundness: '真円度', straightness: '直線性', closure: '閉合', vertexAngles: '角度精度',
  sideUniformity: '辺長均一性', smoothness: '滑らかさ', symmetry: '形状対称性',
  idealFit: '形状への適合', reversals: '折り返しの少なさ',
}

const complexityNames = {
  forms: '独立図形', regions: '閉領域', intersections: '交点', connections: '接続', layers: '階層', ink: '有効な線量',
}

const fusionResults = { fusion: '融合', containment: '包含', independent: '独立' }
const fusionEvidence = {
  containment: '輪郭による完全包含', 'closed-overlap': '閉じた輪郭の交差と内部の重なり',
  'wind-through-interior': '波線が閉じた輪郭の内部を通過', coincident: '筆跡の重複',
  tracing: '同じ筆跡のなぞり描き',
  'open-overlap': '開いた筆跡の部分的な重複',
  'slight-contact': '接触または浅い重なり',
}
const combatModifiers = {
  accuracy: '精度', size: '大きさ', complexity: '複雑度', border: '外周',
  concentration: '魔力集中', evolution: '進化', diminishing: '逓減加算',
  delivery: '形態', aids: '補助効果', powerCap: '単発上限',
}
const castResults = { success: '成功', partial: '一部のみ成功', failed: '失敗', blank: '白紙' }
const castReasons = { 'blank-paper': '白紙', 'no-spells': '魔法なし', 'all-spells-failed': '有効な魔法なし' }
const spellFailureReasons = { 'low-accuracy': `描画精度が${combatSettings.failureThreshold}点未満`, unscored: '描画精度なし' }

const evolutionResults = { evolution: '属性進化', concentration: '魔力集中', independent: '独立' }
const evolutionReasons = { tracing: 'なぞり描き', containment: '完全包含', overlap: '十分な重なり', 'slight-contact': '軽微な接触' }
const evolutionExclusions = {
  tracing: '同じ筆跡のなぞり描き', 'mixed-elements': '異属性を含む未対応の構成',
  'group-overlap': 'グループ全体への重なりが不足', 'containment-priority': '完全包含を優先',
  'slight-contact': '軽微な接触', separate: '離れている',
}

const independentReasons = {
  'same-element': '同一属性の重複', 'three-or-more-marks': '3個以上が重なる未対応の構成',
  'slight-contact': '融合に必要な重なりが不足', 'shared-border-only': '共通外周による囲みのみ',
  separate: '属性紋が離れている', 'single-mark': '属性紋が1つ',
}

type View = 'shapes' | 'relations' | 'hierarchy' | 'evaluation' | 'magic'

const names: Record<ShapeKind, string> = {
  dot: '点', line: '直線', circle: '円', ellipse: '楕円',
  'triangle-up': '上向き三角形', 'triangle-down': '下向き三角形',
  droplet: '水滴形', quadrilateral: '四角形', diamond: 'ひし形', pentagon: '五角形', hexagon: '六角形',
  star: '星形', wave: '波線', spiral: '渦巻き', lightning: '稲妻形', unknown: '未知図形',
}
const colors = ['#5723b2', '#006479', '#a02b43', '#43621d', '#7a4204', '#1351a4']

function color(shape: Shape) {
  return shape.kind === 'unknown' ? '#544853' : colors[shape.order % colors.length]
}

export function setupRecognitionDebug(game: HTMLElement, onDraft: (sheet?: Sheet, result?: AnalysisResult) => void) {
  const toggle = game.querySelector<HTMLButtonElement>('#analysis-toggle')!
  const area = game.querySelector<HTMLElement>('#analysis')!
  const list = area.querySelector<HTMLOListElement>('ol')!
  const tabs = [...area.querySelectorAll<HTMLButtonElement>('[data-view]')]
  const status = area.querySelector<HTMLElement>('#analysis-status')!
  const save = area.querySelector<HTMLButtonElement>('#analysis-export')!
  const overlay = game.querySelector<HTMLCanvasElement>('#analysis-overlay')!
  const ctx = overlay.getContext('2d')!
  const updateGlow = setupElementGlow(game.querySelector<HTMLElement>('.paper-surface')!)
  let worker: Worker | undefined
  let sheet: Sheet | undefined
  let shapes: Shape[] = []
  let structure: RelationAnalysis | undefined
  let evaluation: MagicEvaluation | undefined
  let view: View = 'shapes'
  const queue = createAnalysisQueue(
    request => worker?.postMessage(request),
    () => {
      shapes = queue.draft?.shapes ?? []
      structure = queue.draft?.structure
      evaluation = queue.draft?.evaluation
      updateGlow(queue.state === 'error' ? undefined : sheet, queue.draft)
      onDraft(queue.state === 'error' ? undefined : sheet, queue.draft)
      render()
    },
    (cast, sourceSheet) => game.dispatchEvent(new CustomEvent('magic:cast', { bubbles: true, detail: { ...cast, sourceSheet } })),
  )

  function redraw() {
    if (overlay.hidden) return
    const { clientWidth: width, clientHeight: height } = overlay
    if (!width || !height) return
    const pixels = canvasSize(width, height, devicePixelRatio)
    if (overlay.width !== pixels.width) overlay.width = pixels.width
    if (overlay.height !== pixels.height) overlay.height = pixels.height
    ctx.setTransform(pixels.width / width, 0, 0, pixels.height / height, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (!sheet || !shapes.length) return
    const fit = fitSheet(sheet, { width, height })
    const strokes = new Map(sheet.strokes.map(stroke => [stroke.id, stroke]))
    const x = (value: number) => fit.x + value * fit.scale
    const y = (value: number) => fit.y + value * fit.scale

    function mark(point: Point, fill: string, radius = 3.2) {
      ctx.fillStyle = fill
      ctx.strokeStyle = '#fff3d7'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(x(point.x), y(point.y), radius, 0, 2 * Math.PI)
      ctx.fill()
      ctx.stroke()
    }

    function line(points: Point[], stroke: string, dashed = false) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = 2
      ctx.setLineDash(dashed ? [4, 4] : [])
      ctx.beginPath()
      ctx.moveTo(x(points[0].x), y(points[0].y))
      for (const point of points.slice(1)) ctx.lineTo(x(point.x), y(point.y))
      ctx.stroke()
      ctx.setLineDash([])
    }

    const index = new Map(shapes.map(shape => [shape.id, shape]))
    const nodes = new Map(structure?.hierarchy.nodes.map(node => [node.id, node]))
    if (view === 'relations' && structure) {
      for (const relation of structure.relations) {
        for (const point of relation.intersections) mark(point, '#982846', 3.6)
        for (const point of relation.contacts) mark(point, '#156b79', 3)
        if (relation.concentric) mark(index.get(relation.ids[0])!.center, '#68437d', 5)
      }
      for (const edge of structure.connections.edges) {
        for (const connection of edge.lines) {
          for (const id of connection.strokeIds) line(strokes.get(id)!.points, '#006257')
          for (const point of connection.attachment) mark(point, '#006257')
        }
      }
    }
    if (view === 'hierarchy' && structure) {
      for (const node of structure.hierarchy.nodes) {
        const shape = index.get(node.id)!
        if (shape.outline) line([...shape.outline, shape.outline[0]], ['#522398', '#056877', '#9a3c23'][node.depth - 1], Boolean(node.foldedInto))
      }
    }

    for (const shape of shapes) {
      const box = shape.bounds
      if (view !== 'shapes') {
        const node = nodes.get(shape.id)
        ctx.fillStyle = color(shape)
        ctx.font = 'bold 12px system-ui'
        const label = view === 'hierarchy' && node ? `${shape.order + 1} · ${node.depth}層` : String(shape.order + 1)
        ctx.fillText(label, Math.min(width - 39, x(box.minX) + 2), Math.max(14, y(box.minY) - 7))
        continue
      }
      ctx.strokeStyle = ctx.fillStyle = color(shape)
      ctx.lineWidth = 1
      ctx.setLineDash(shape.kind === 'unknown' ? [2, 3] : [5, 3])
      ctx.strokeRect(x(box.minX) - 4, y(box.minY) - 4, shape.size.width * fit.scale + 8, shape.size.height * fit.scale + 8)
      ctx.setLineDash([])
      ctx.lineWidth = 2.2
      ctx.globalAlpha = 0.65
      for (const id of shape.strokeIds) {
        const points = strokes.get(id)!.points
        ctx.beginPath()
        ctx.moveTo(x(points[0].x), y(points[0].y))
        for (const point of points.slice(1)) ctx.lineTo(x(point.x), y(point.y))
        ctx.stroke()
      }
      ctx.globalAlpha = 1
      for (const vertex of shape.vertices) {
        ctx.beginPath()
        ctx.arc(x(vertex.x), y(vertex.y), 3.2, 0, Math.PI * 2)
        ctx.fillStyle = '#fff5d8'
        ctx.fill()
        ctx.stroke()
      }
      ctx.fillStyle = color(shape)
      ctx.fillRect(x(shape.center.x) - 2, y(shape.center.y) - 2, 4, 4)
      ctx.font = 'bold 12px system-ui'
      ctx.fillText(String(shape.order + 1), Math.min(width - 18, x(box.minX) + 2), Math.max(14, y(box.minY) - 8))
    }
  }

  function render() {
    if (area.hidden) return
    save.disabled = !queue.draft && queue.latestCast?.status !== 'ready'
    const state = queue.state
    status.textContent = state === 'error' ? '解析を実行できませんでした。'
      : state === 'pending' ? '解析中…' : shapes.length || view === 'magic' ? '' : '羊皮紙に図形を描くと、ここに結果が表示されます。'
    const rows = view === 'magic' ? magicRows() : view === 'shapes' ? shapeRows()
      : view === 'evaluation' ? evaluation && shapes.length ? evaluationRows(evaluation) : []
      : structure ? structureRows(structure) : []
    list.replaceChildren(...rows)
    redraw()
  }

  function rowText(titleText: string, detail: string) {
    const row = document.createElement('li')
    const title = document.createElement('strong')
    const info = document.createElement('span')
    title.textContent = titleText
    info.textContent = detail
    row.append(title, info)
    return row
  }

  function structureRows(data: RelationAnalysis) {
    const numbers = new Map(shapes.map(shape => [shape.id, shape.order + 1]))
    const label = (id: string) => `#${numbers.get(id)}`
    if (view === 'hierarchy') {
      const labels = new Map(data.hierarchy.nodes.map(node => [node.id, node]))
      const rows: HTMLElement[] = []
      function add(id: string) {
        const node = labels.get(id)!
        const parent = node.parentId ? `親 ${label(node.parentId)}` : '外周・独立'
        const folded = node.foldedInto ? ` · 元${node.rawDepth}層 → ${label(node.foldedInto)}へ集約` : ''
        const row = rowText(`${label(id)} · ${node.depth}層`, parent + folded)
        row.dataset.depth = String(node.depth)
        row.style.paddingInlineStart = `${(node.depth - 1) * 0.65}rem`
        rows.push(row)
        for (const child of node.childIds) add(child)
      }
      for (const root of data.hierarchy.roots) add(root)
      return rows
    }
    const rows = data.connections.edges.map(edge => {
      const kinds = edge.lines.map(line => line.kind === 'straight' ? '直線' : '曲線').join('・')
      return rowText(`${edge.endpoints.map(label).join(' ↔ ')}　接続`, `${edge.lines.length}本 · ${kinds}`)
    })
    for (const relation of data.relations) {
      const details: string[] = []
      if (relation.contains) details.push(`${label(relation.contains)} が包含`)
      if (relation.concentric) details.push('同心')
      if (relation.overlap === 'partial') details.push('部分重複')
      if (relation.overlap === 'coincident') details.push('輪郭重複')
      if (relation.intersections.length) details.push(`交点 ${relation.intersections.length}`)
      if (relation.contacts.length) details.push(`接触点 ${relation.contacts.length}`)
      rows.push(rowText(relation.ids.map(label).join(' / '), details.join(' · ')))
    }
    if (data.order.completed.length) {
      rows.push(rowText('開始順', data.order.started.map(label).join(' → ')))
      rows.push(rowText('完成順', data.order.completed.map(label).join(' → ')))
    }
    return rows
  }

  function evaluationRows(report: MagicEvaluation) {
    const score = (value: number | null) => value === null ? '—' : value.toFixed(1)
    const { geometry: g, breakdown } = report
    const number = (value: number) => value.toFixed(2)
    function heading(title: string) {
      const row = document.createElement('li')
      row.className = 'evaluation-heading'
      row.textContent = title
      return row
    }
    const summary = rowText('描画精度', `${score(report.accuracy)} / 100 · ランク ${report.rank ?? '—'}`)
    summary.className = 'evaluation-summary'
    return [
      summary,
      rowText('複雑度', `${score(report.complexity)} / 100`),
      rowText('認識信頼度', `${score(report.recognitionConfidence)}%`),
      heading('描画精度の内訳'),
      rowText('個別評価の平均', score(breakdown.accuracy.meanShapeAccuracy)),
      rowText('往復による補正', `${score(-breakdown.accuracy.backtrackPenalty || 0)} 点`),
      ...report.shapes.map((item, i) => {
        const row = document.createElement('li')
        const details = document.createElement('details')
        const summary = document.createElement('summary')
        const label = document.createElement('span')
        const grade = document.createElement('strong')
        label.textContent = `#${i + 1} ${names[item.kind]}`
        grade.textContent = `${score(item.accuracy)} · ${item.rank}`
        summary.append(label, grade)
        details.append(summary)
        const fields = document.createElement('dl')
        for (const [metric, value] of Object.entries(item.metrics)) {
          const weight = item.breakdown.find(detail => detail.metric === metric)?.weight
          const term = document.createElement('dt')
          const description = document.createElement('dd')
          term.textContent = metrics[metric as Metric]
          description.textContent = `${score(value)} · ${weight === undefined ? '参考' : `配点比 ${Math.round(weight * 100)}%`}`
          fields.append(term, description)
        }
        if (fields.childElementCount) details.append(fields)
        row.className = 'evaluation-detail'
        row.append(details)
        return row
      }),
      heading('複雑度の内訳'),
      rowText('運筆の整合性・重複を除いた線の割合', `${score(breakdown.coherence * 100)}% · ${score(breakdown.novelty * 100)}%`),
      ...breakdown.complexity.map(item => rowText(complexityNames[item.component], `${score(item.points)} / ${item.max}`)),
      heading('幾何学的特徴'),
      rowText('図形・筆画', `${g.shapeCount}図形 · ${g.strokeCount}筆`),
      rowText('閉領域（近似）・閉図形', `${g.closedRegions}領域 · ${g.closedFigures}図形`),
      rowText('交点（近似）', String(g.intersections)),
      rowText('総延長・線密度', `${number(g.normalizedLength)} · ${number(g.density)}（紙基準）`),
      rowText('回転対称性（近似）', g.rotationSymmetry.map(item => `${item.order}回 ${score(item.score)}`).join(' · ') || '—'),
      rowText('鏡映対称性（近似）', g.mirrorSymmetry
        ? `${score(g.mirrorSymmetry.score)} · 軸 ${Math.round(g.mirrorSymmetry.angle * 180 / Math.PI)}°` : '—'),
      rowText('同心度・配置の規則性', `${score(g.concentricity)}（${g.concentricPairs}組） · ${score(g.placementRegularity)}`),
      rowText('中心からの距離分布', g.radialDistribution.map(bin => bin.count).join(' / ')),
      rowText('最大階層', `${g.depth}層（元 ${g.rawDepth}層）`),
      rowText('占有面積（近似）', `${number(g.occupiedArea)} px²`),
      rowText('未知図形の割合', `${score(g.unknownRatio * 100)}%`),
      rowText('重複・往復（近似）', `${score(g.overlapRatio * 100)}% · ${score(g.backtrackRatio * 100)}%`),
    ]
  }

  function shapeRows() {
    return shapes.map((shape, i) => {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      const badge = document.createElement('span')
      badge.className = 'analysis-badge'
      badge.style.backgroundColor = color(shape)
      badge.textContent = String(shape.order + 1)
      title.append(badge, names[shape.kind])
      const scores = document.createElement('span')
      scores.className = 'analysis-scores'
      const percent = (score: number) => `${Math.round(score * 100)}%`
      const confidence = shape.kind === 'unknown' ? '—' : percent(shape.confidence)
      const precision = evaluation?.shapes[i].accuracy
      scores.textContent = `信頼度 ${confidence}　描画精度 ${precision === undefined ? '—' : precision.toFixed(1)}`
      row.dataset.kind = shape.kind
      row.append(title, scores)
      return row
    })
  }

  function magicRows() {
    const rows: HTMLLIElement[] = []
    function section(title: string, pending: string, result?: AnalysisResult) {
      const heading = document.createElement('li')
      heading.className = 'evaluation-heading'
      heading.textContent = title
      rows.push(heading)
      if (!result) {
        rows.push(rowText(pending, ''))
        return
      }
      const { activation, paperOutput } = result.magic
      const format = (value: number) => value.toFixed(2)
      rows.push(rowText('発動判定', [castResults[activation.result], activation.reason ? castReasons[activation.reason] : '',
        `成功 ${activation.successCount}・失敗 ${activation.failedCount}`].filter(Boolean).join(' · ')))
      rows.push(rowText('羊皮紙の最大合計威力', `${format(paperOutput.maxTotalPower)} · 上限 ${format(paperOutput.limit)}`))
      const labelById = new Map(result.shapes.map(shape => [shape.id, `#${shape.order + 1} ${names[shape.kind]}`]))
      const labels = (ids: string[]) => ids.map(id => labelById.get(id) ?? id).join('、') || 'なし'
      for (const spell of result.magic.spells) {
        const behavior = spell.behavior
        const form = behavior ? deliveryNames[behavior.delivery] : formNames[spell.form]
        const row = rowText(spell.name, `${elementNames[spell.element]} · ${form}`)
        row.className = 'evaluation-summary'
        row.dataset.element = spell.element
        rows.push(row, rowText('構成図形', labels(spell.shapeIds)), rowText('外周', labels(spell.borders.map(border => border.shapeId))))
        const { reason } = spell
        if (spell.fusion) {
          const { sourceElements, primary, secondary, shapeIds, commonBorderIds, result: decision } = spell.fusion
          rows.push(rowText('融合判定', `${fusionResults[decision]} · ${sourceElements.map(element => elementNames[element]).join('＋')} → ${elementNames[spell.element]}`),
            rowText('融合対象 ID', shapeIds.join('、')),
            rowText('共通外周', labels(commonBorderIds)))
          if (primary && secondary) rows.push(rowText('主属性・副属性', `${elementNames[primary]}・${elementNames[secondary]}`))
          for (const evidence of spell.fusion.evidence) {
            rows.push(rowText('融合判定の根拠', `${fusionEvidence[evidence.reason]} · 交点 ${evidence.intersectionCount} · 内部 ${evidence.interior.fractions.map(value => Math.round(value * 100) + '%').join(' / ')}`))
          }
        } else if (spell.evolution) {
          const evolution = spell.evolution
          rows.push(rowText('進化判定', `${evolutionResults[evolution.result]} · ${elementNames[evolution.baseElement]} → ${elementNames[evolution.element]}`),
            rowText('進化段階・有効数', `第${evolution.stage}段階 · ${evolution.effectiveCount}個`),
            rowText('進化元の図形ID', evolution.sourceShapeIds.join('、')),
            rowText('魔力集中', evolution.concentration ? 'あり' : 'なし'))
          if (evolution.diminishing.extraCount) rows.push(rowText('逓減強化',
            `追加 ${evolution.diminishing.extraCount}個 · 係数 ${evolution.diminishing.weights.join('、')}`))
          for (const evidence of evolution.evidence) {
            rows.push(rowText('進化判定の根拠', `${evolutionReasons[evidence.relation]} · ${evidence.shapeIds.join('、')} · 交点 ${evidence.intersections}`))
          }
          for (const item of evolution.exclusions) rows.push(rowText('進化からの除外', `${item.shapeId} · ${evolutionExclusions[item.reason]}`))
        } else {
          rows.push(rowText('判定理由', reason.rule === 'element-mark' ? '基本属性紋' : '属性紋のない紙の図形'))
        }
        if (spell.launch && result.magic.spells.length > 1) {
          const { position, sizeScale } = spell.launch
          rows.push(rowText('独立発射の位置・サイズ', `(${position.x.toFixed(2)}, ${position.y.toFixed(2)}) · ×${sizeScale.toFixed(2)}`))
        }
        const combat = spell.combat
        rows.push(
          rowText('発動・精度', `${combat.activation.reason ? spellFailureReasons[combat.activation.reason] : '成功'} · ${combat.accuracy ?? '—'}点 (${combat.rank ?? '—'})`),
          rowText('基礎威力 → 最終威力', `${combat.basePower} → ${format(combat.finalPower)}`),
          rowText('命中威力', `${combat.shotCount}発 · 1発 ${format(combat.perShotPower)} · 最大 ${format(combat.maxTotalPower)}`),
          rowText('弾速・攻撃範囲・持続', `${combat.projectileSpeed === null ? '—' : format(combat.projectileSpeed)} · ${format(combat.attackRange)} · ${format(combat.durationSeconds)}秒`),
          rowText('障壁耐久・硬直', `${combat.barrierDurability === null ? '—' : format(combat.barrierDurability)} · ${combat.hitStun.canStagger ? combat.hitStun.seconds + '秒' : 'なし'}`),
          rowText('威力補正', Object.entries(combatModifiers).map(([key, label]) =>
            label + ' ×' + format(combat.modifiers[key as keyof typeof combatModifiers]))
            .concat('紙の総出力 ×' + format(combat.paperMultiplier)).join('、')),
        )
        if (behavior) {
          const effects = behavior.effects.map(effect =>
            `${effect.trigger === 'impact' ? '着弾時' : '配置時'}に${effectNames[effect.kind]}`)
          const aids = behavior.aids.map(aid => aidNames[aid])
          rows.push(rowText(spell.fusion ? '統合された追加効果' : '追加効果', [...effects, ...aids].join('、') || 'なし'))
          const count = behavior.shots.length
          rows.push(rowText('発射数', `${count}発${behavior.omittedShotCount ? ` · 上限 ${behavior.shotLimit}発、${behavior.omittedShotCount}個除外` : ''}`))
          if (count) {
            const positions = behavior.shots.map(shot => `(${shot.position.x.toFixed(2)}, ${shot.position.y.toFixed(2)})`)
            rows.push(rowText('発射位置 x, y', positions.join('、')))
          }
          if (behavior.trajectory) {
            const { trajectory } = behavior
            rows.push(rowText('軌道方向', `${trajectory.routes.map(route => routeNames[route]).join('＋')} · ${Math.round(trajectory.angle * 180 / Math.PI)}°`))
          }
          const bonuses = behavior.outer.bonuses.map(bonus => bonusNames[bonus])
          rows.push(rowText('外周補正', [behavior.outer.circleLayers ? `円 ${behavior.outer.circleLayers}重` : '',
            ...bonuses, behavior.outer.greatMagicCandidate ? '大魔法候補' : ''].filter(Boolean).join(' · ') || 'なし'))
          const preview = document.createElement('li')
          preview.className = 'magic-behavior-preview'
          preview.append(magicPreview(behavior))
          rows.push(preview)
        }
      }
      for (const decision of result.magic.fusionDecisions) {
        if (!decision.independentReason || decision.shapeIds.length > 1 && new Set(decision.sourceElements).size === 1) continue
        rows.push(rowText(`独立 · ${decision.sourceElements.map(element => elementNames[element]).join('＋')}`,
          `${independentReasons[decision.independentReason]} · ${decision.shapeIds.join('、')}`))
      }
      for (const item of result.magic.unusedReasons) {
        const owner = item.markId ? ` · 対象 ${labels([item.markId])}` : ''
        rows.push(rowText(labels([item.shapeId]), rejectionNames[item.reason] + owner))
      }
      rows.push(rowText('未使用の図形', labels(result.magic.unusedShapeIds)),
        rowText('未使用の筆画', result.magic.unusedStrokeIds.map(String).join('、') || 'なし'))
    }
    section('編集中', queue.state === 'pending' ? '解析中…' : '未描画', queue.draft)
    const cast = queue.latestCast
    section(cast ? `直前の発動 #${cast.id}` : '直前の発動',
      cast?.status === 'pending' ? '発動した紙を解析中…'
        : cast?.status === 'error' ? '発動した紙の解析に失敗しました' : '未発動', cast?.analysis)
    return rows
  }

  function restartWorker() {
    worker?.terminate()
    worker = undefined
    try {
      const next = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker = next
      next.onmessage = ({ data }: MessageEvent<AnalysisResult>) => {
        if (worker === next) queue.receive(data)
      }
      next.onerror = () => {
        if (worker !== next) return
        next.terminate()
        worker = undefined
        queue.fail()
      }
    } catch {
      queue.fail()
    }
  }
  restartWorker()
  game.addEventListener('parchment:send', event => {
    sheet = undefined
    updateGlow(undefined, undefined, false)
    queue.release((event as CustomEvent<Sheet>).detail)
  })
  toggle.addEventListener('click', () => {
    area.hidden = !area.hidden
    overlay.hidden = area.hidden
    toggle.setAttribute('aria-pressed', String(!area.hidden))
    render()
  })
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      view = tab.dataset.view as View
      for (const button of tabs) button.setAttribute('aria-pressed', String(button === tab))
      render()
    })
  }
  save.addEventListener('click', () => {
    const draft = queue.draft
    const lastCast = queue.latestCast
    if (!draft && lastCast?.status !== 'ready') return
    const blob = new Blob([JSON.stringify({
      schemaVersion: 9, sheet: draft ? sheet : null, ...draft, lastCast,
    }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'drawmagic-shapes.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  new ResizeObserver(redraw).observe(overlay)

  return {
    update(updated?: Sheet) {
      sheet = updated
      queue.update(updated)
    },
    reset() {
      sheet = undefined
      queue.reset()
      restartWorker()
    },
  }
}
