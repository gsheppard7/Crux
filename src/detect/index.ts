export {
  NAMED_COLORS,
  deltaE,
  hexToRgb,
  hsvToRgb,
  labToRgb,
  matchesEyedropper,
  matchesNamedColor,
  rgbToHex,
  rgbToHsv,
  rgbToLab,
  type Hsv,
  type Lab,
  type NamedColor,
  type NamedColorName,
  type Rgb,
} from './color'

export {
  classifyComponent,
  classifyHolds,
  type ClassifiedHold,
  type ClassifyOptions,
} from './classify'

export {
  createImageData,
  detectFloorV,
  downscaleToImageData,
  segmentHolds,
  type ColorTarget,
  type SegmentComponent,
  type SegmentOptions,
  type SegmentResult,
} from './segment'

export {
  detectHolds,
  detectHoldsFromImageData,
  sampleFromHex,
  type DetectColor,
  type DetectOptions,
  type DetectResult,
} from './detect'

export { classicalDetector } from './detector'
export { legacyClassicalDetector } from './legacyDetector'
export { groupHoldsIntoRoutes, routeColorDistance, type RouteGroupingOptions } from './routes'
export {
  applyHomography,
  computeHomography4Pt,
  estimateWallFromGrid,
  meanReprojectionError,
  type GridCalibrationInput,
  type Point2D,
} from './wall'
export {
  DatasetManifestSchema,
  HoldLabelSchema,
  PhotoLabelSchema,
  evaluateDataset,
  evaluatePhoto,
  findGymSplitLeaks,
  formatEvaluationTable,
  holdMaskIoU,
  runDetectorBenchmark,
  type AggregateMetrics,
  type BenchmarkCase,
  type DatasetEvaluationReport,
  type DatasetManifest,
  type HoldLabel,
  type PhotoEvaluation,
  type PhotoLabel,
} from './metrics'

export { segmentHoldAt } from './segmentAt'
