import type { MagicEvaluation } from '../evaluation/evaluate.ts'
import type { MagicGeneration } from '../magic/generate.ts'
import type { Sheet } from '../parchment/sheet.ts'
import type { RelationAnalysis } from '../relations/analyze.ts'
import type { Shape } from './recognize.ts'

export interface AnalysisRequest {
  revision: number
  sheet: Sheet
}

export interface AnalysisResult {
  revision: number
  shapes: Shape[]
  structure: RelationAnalysis
  evaluation: MagicEvaluation
  magic: MagicGeneration
  analysisMs: number
  relationMs: number
  evaluationMs: number
  magicMs: number
}
