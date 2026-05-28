export type AssetFileType = 'image' | 'video' | 'other'

export interface AssetFile {
  name: string
  path: string
  relativePath: string
  sourceLabel: string
  isFromSubfolder: boolean
  extension: string
  type: AssetFileType
  size: number
  dimensions?: {
    width: number
    height: number
  }
  previewUrl?: string
  previewStatus?: 'ready' | 'unsupported' | 'failed'
}

export interface AssetFolder {
  name: string
  path: string
  relativePath: string
}

export interface FolderScanResult {
  path: string
  files: AssetFile[]
  images: AssetFile[]
  videos: AssetFile[]
  folders: AssetFolder[]
  totals: {
    files: number
    images: number
    videos: number
    others: number
    folders: number
  }
}

export interface ProductRecognition {
  brand: string
  series: string
  chassis: string
  productName: string
  englishType: string
  productForm: string
  material: string
  style: string
}

export type AIProvider = 'openai' | 'deepseek' | 'bailian'

export interface AISettingsState {
  hasApiKey: boolean
  maskedApiKey: string
  provider: AIProvider
  baseURL: string
  model: string
}

export interface AISettingsInput {
  apiKey: string
  provider: AIProvider
  baseURL?: string
  model?: string
}

export type AIConnectionStatus = 'unconfigured' | 'pending' | 'testing' | 'success' | 'failed'

export interface AIConnectionResult {
  ok: boolean
  message: string
  detail?: string
  statusCode?: number
  errorCode?: string
  critical?: boolean
}

export type AIAnalysisCategory = '装车效果图' | '产品单体图' | '产品细节图' | '待人工确认素材' | '不建议使用素材'
export type AIAnalysisRecommendedUse = '首图候选' | '主图候选' | '详情页候选' | '暂不使用'
export type AIConfidence = '高' | '中' | '低'

export interface AIImageAnalysis {
  mainCategory: AIAnalysisCategory
  content: string
  recommendedUse: AIAnalysisRecommendedUse
  featured: boolean
  needsReview: boolean
  reason: string
  confidence: AIConfidence
}

export interface AIAnalyzeImagePayload {
  file: AssetFile
  recognition: ProductRecognition
}

export type GlobalSelectionGroup =
  | '首图核心装车素材'
  | '主图装车备选素材'
  | '产品单体核心素材'
  | '产品细节核心素材'
  | '详情补充素材'
  | '已淘汰素材'

export type GlobalSelectionPriority = 'P1' | 'P2' | 'P3'

export interface GlobalSelectionCandidate {
  id: string
  file: AssetFile
  currentCategory: string
  currentRecommendedUse: string
  currentContent: string
  outputName: string
  featured: boolean
  needsReview: boolean
  aiReason?: string
  aiConfidence?: string
}

export interface GlobalSelectionItem {
  fileId: string
  group: GlobalSelectionGroup
  priority: GlobalSelectionPriority
  reason: string
  module2Preferred: boolean
  keepForReview: boolean
}

export interface AIGlobalSelectionPayload {
  recognition: ProductRecognition
  candidates: GlobalSelectionCandidate[]
}

export type AIGlobalSelectionResult =
  | {
      ok: true
      selections: GlobalSelectionItem[]
      summary: string
    }
  | {
      ok: false
      message: string
      detail?: string
      statusCode?: number
      errorCode?: string
      critical?: boolean
    }

export interface CompetitorScreenshot {
  id: string
  name: string
  type: string
  dataUrl: string
}

export interface CompetitorInfoInput {
  id: string
  title: string
  link?: string
  screenshots: CompetitorScreenshot[]
  sellingPoints: string
  description: string
  notes?: string
}

export type ProductInfoFieldKey =
  | 'productChineseName'
  | 'englishProductName'
  | 'productType'
  | 'styleName'
  | 'material'
  | 'brand'
  | 'series'
  | 'chassisCode'
  | 'fitmentYears'
  | 'facelift'
  | 'compatibleBumper'
  | 'incompatibleRange'
  | 'installPosition'
  | 'missingInformation'

export type ProductInfoConfidence = '高' | '中' | '低'
export type ProductInfoConfirmStatus = '待确认' | '已确认' | '不采用' | '待补充'

export interface ProductInfoCandidateField {
  key: ProductInfoFieldKey
  label: string
  candidate: string
  evidence: string
  confidence: ProductInfoConfidence
  status?: ProductInfoConfirmStatus
}

export interface SupplierQuestion {
  id: string
  question: string
  reason: string
  relatedFields: ProductInfoFieldKey[]
}

export interface AIProductInfoExtractionPayload {
  recognition: ProductRecognition
  competitors: CompetitorInfoInput[]
  files: AssetFile[]
}

export type AIProductInfoExtractionResult =
  | {
      ok: true
      fields: ProductInfoCandidateField[]
      supplierQuestions: SupplierQuestion[]
      summary: string
    }
  | {
      ok: false
      message: string
      detail?: string
      statusCode?: number
      errorCode?: string
      critical?: boolean
    }

export interface ConfirmedProductInfo {
  values: Partial<Record<ProductInfoFieldKey, string>>
  evidence: Partial<Record<ProductInfoFieldKey, string>>
}

export interface PublicationAttribute {
  id: string
  nameEn: string
  valueEn: string
  nameZh: string
  valueZh: string
}

export interface PublicationBullet {
  id: string
  textEn: string
  textZh: string
}

export interface KeywordCoverageItem {
  keyword: string
  usedIn: string
  covered: boolean
}

export type PublicationReviewStatus = '待审核' | '已审核'

export interface PublicationContent {
  titleEn: string
  titleZh: string
  attributes: PublicationAttribute[]
  bullets: PublicationBullet[]
  keywordCoverage: KeywordCoverageItem[]
  missingFields: string[]
  reviewStatus: PublicationReviewStatus
  updatedAt: string
}

export interface AIPublicationContentPayload {
  recognition: ProductRecognition
  confirmedProductInfo: ConfirmedProductInfo
}

export type AIPublicationContentResult =
  | {
      ok: true
      content: Omit<PublicationContent, 'reviewStatus' | 'updatedAt'>
      summary: string
    }
  | {
      ok: false
      message: string
      detail?: string
      statusCode?: number
      errorCode?: string
      critical?: boolean
    }

export type AIAnalyzeImageResult =
  | {
      ok: true
      analysis: AIImageAnalysis
    }
  | {
      ok: false
      message: string
      detail?: string
      statusCode?: number
      errorCode?: string
      critical?: boolean
    }
