import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileArchive,
  ImagePlus,
  PackageCheck,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type {
  AIConnectionStatus,
  CompetitorInfoInput,
  CompetitorScreenshot,
  ConfirmedProductInfo,
  FolderScanResult,
  KeywordCoverageItem,
  ProductInfoCandidateField,
  ProductInfoConfirmStatus,
  ProductInfoFieldKey,
  ProductRecognition,
  PublicationAttribute,
  PublicationBullet,
  PublicationContent,
  SupplierQuestion
} from '../../shared/types'

interface ProductInfoVerificationPageProps {
  aiReady: boolean
  aiStatus: AIConnectionStatus
  aiStatusMessage: string
  recognition: ProductRecognition
  scanResult: FolderScanResult | null
}

interface OrganizedImageAsset {
  originalName: string
  path: string
  sourceLabel: string
  category?: string
  recommendedUse?: string
  content?: string
  featured?: boolean
}

type ListingFieldStatus = 'confirmed' | 'pending_confirmation' | 'conflict' | 'not_applicable'
type PrePublishCheckResult = 'pass' | 'warning' | 'block'

interface ListingRecordField {
  value: string | null
  status: ListingFieldStatus
  source: string
  notes?: string
}

interface ListingRecordAttribute {
  name: string
  field: ListingRecordField
}

interface ListingRecordHighlight {
  title: string
  content: string
  status: Exclude<ListingFieldStatus, 'not_applicable'>
  chinese_review: string
  risk_notes?: string
}

interface ListingRecordKeywordGroup {
  category: string
  approved: string[]
  pending: string[]
  risky: string[]
}

interface PrePublishCheck {
  name: string
  result: PrePublishCheckResult
  message: string
}

interface ListingRecord {
  product_identity: Record<string, ListingRecordField>
  title: {
    english: string
    character_count: number
    chinese_translation: string
    status: Exclude<ListingFieldStatus, 'not_applicable'>
    risk_notes?: string
  }
  fixed_attributes: ListingRecordAttribute[]
  custom_attributes: ListingRecordAttribute[]
  product_highlights: ListingRecordHighlight[]
  keywords: ListingRecordKeywordGroup[]
  validation: {
    publishable: boolean
    checks: PrePublishCheck[]
  }
}

interface PublishPackagePreview {
  packageId: string
  generatedAt: string
  skillRuleSet: {
    name: 'zeson-alibaba-listing-content'
    appliedRules: string[]
  }
  confirmedProductInfo: ConfirmedProductInfo
  publicationContent: PublicationContent
  listingRecord: ListingRecord
  fixedAttributeNotice: string
  prePublishValidation: {
    publishable: boolean
    checks: PrePublishCheck[]
  }
  imageAssets: OrganizedImageAsset[]
  reviewRecords: {
    productInfoConfirmedAt: string
    publicationReviewedAt: string
  }
  pendingPublishRecord: {
    status: '待发布'
    target: '阿里国际站后台自动填充插件'
    note: string
  }
}

interface SavedStageOneData {
  folderPath: string
  updatedAt: string
  competitors: CompetitorInfoInput[]
  aiFields: ProductInfoCandidateField[]
  fields: ProductInfoCandidateField[]
  supplierQuestions: SupplierQuestion[]
  productInfoSummary: string
  productInfoConfirmedAt?: string
  publicationContent?: PublicationContent
  publicationSummary?: string
  packagePreview?: PublishPackagePreview | null
}

const CUSTOM_ATTRIBUTE_COUNT = 10
const PRODUCT_HIGHLIGHT_COUNT = 5
const FIXED_ATTRIBUTE_NOTICE = '固定属性必须依据阿里国际站后台实际叶子类目字段截图逐字段映射；当前版本未接入后台字段截图，因此不编造固定属性。'

const skillAppliedRules = [
  '只使用人工已确认产品信息生成正式发布字段',
  '标题控制在 128 characters 内，未确认适配、材质、年份和 LCI 信息不得写入',
  '后台固定属性需依据真实类目字段截图映射，当前不编造固定属性',
  '生成 10 条自定义属性，不机械复写固定属性',
  'PRODUCT HIGHLIGHTS 最多 5 条，英文格式为 Title: Content',
  '发布前拦截未确认的 OE/OEM、Perfect Fit、UV、Autoclave、Bolt-On、No Drilling、Warranty、Delivery Time 等风险承诺'
]

const fieldDefinitions: Array<{ key: ProductInfoFieldKey; label: string; requiredForProductInfo: boolean }> = [
  { key: 'productChineseName', label: '产品中文名称', requiredForProductInfo: true },
  { key: 'englishProductName', label: '产品英文名称', requiredForProductInfo: true },
  { key: 'productType', label: '产品类型', requiredForProductInfo: true },
  { key: 'styleName', label: '款式', requiredForProductInfo: true },
  { key: 'material', label: '材质', requiredForProductInfo: true },
  { key: 'brand', label: '汽车品牌', requiredForProductInfo: true },
  { key: 'series', label: '车系', requiredForProductInfo: true },
  { key: 'chassisCode', label: '底盘代码', requiredForProductInfo: true },
  { key: 'fitmentYears', label: '适配年份', requiredForProductInfo: true },
  { key: 'facelift', label: 'Pre-LCI / LCI', requiredForProductInfo: true },
  { key: 'compatibleBumper', label: '适配包围', requiredForProductInfo: true },
  { key: 'incompatibleRange', label: '不适配范围', requiredForProductInfo: true },
  { key: 'installPosition', label: '安装位置', requiredForProductInfo: true },
  { key: 'missingInformation', label: '仍需补充的信息', requiredForProductInfo: false }
]

const statusOptions: ProductInfoConfirmStatus[] = ['待确认', '已确认', '不采用', '待补充']

const listingIdentityKeyMap: Partial<Record<ProductInfoFieldKey, string>> = {
  productChineseName: 'product_chinese_name',
  englishProductName: 'english_product_name',
  productType: 'product_type',
  styleName: 'design_style',
  material: 'material_type',
  brand: 'car_make',
  series: 'car_series',
  chassisCode: 'chassis_code',
  fitmentYears: 'year_range',
  facelift: 'facelift_version',
  compatibleBumper: 'fitment_restriction',
  incompatibleRange: 'incompatible_range',
  installPosition: 'installation_position',
  missingInformation: 'missing_information'
}

const guardedClaimPatterns: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Dry Carbon Fiber', pattern: /\bDry\s+Carbon\s+Fiber\b/i },
  { label: 'Forged Carbon Fiber', pattern: /\bForged\s+Carbon\s+Fiber\b/i },
  { label: 'Pre-preg', pattern: /\bPre[-\s]?preg\b/i },
  { label: 'Autoclave', pattern: /\bAutoclave\b/i },
  { label: 'UV-Resistant Clear Coat', pattern: /\bUV[-\s]?Resistant\b|\bUV\s+Clear\s+Coat\b/i },
  { label: 'Bolt-On', pattern: /\bBolt[-\s]?On\b/i },
  { label: 'No Drilling', pattern: /\bNo\s+Drilling\b/i },
  { label: 'Pre-Drilled Holes', pattern: /\bPre[-\s]?Drilled\b/i },
  { label: 'Hardware Included', pattern: /\bHardware\s+Included\b/i },
  { label: '3M Tape', pattern: /\b3M\s+Tape\b/i },
  { label: 'OE/OEM/Genuine/Original', pattern: /\bOE\s+Number\b|\bOEM\b|\bGenuine\b|\bOriginal\s+BMW\b|\bOEM[-\s]?grade\b/i },
  { label: 'Perfect Fit / 100% Fit', pattern: /\bPerfect\s+Fit\b|\b100%\s*Fit\b|\bZero[-\s]?Gap\b/i },
  { label: 'Performance / Weight Reduction', pattern: /\bAerodynamic\s+Performance\b|\bWeight\s+Reduction\b|\bLightweight\s+Performance\b/i },
  { label: 'Warranty', pattern: /\bWarranty\b|\bGuarantee\b/i },
  { label: 'Delivery Time / DDP', pattern: /\bDelivery\s+Time\b|\bDDP\b/i },
  { label: 'MOQ / Private Label', pattern: /\bMOQ\b|\bPrivate\s+Label\b/i }
]

function storageKeyFor(folderPath: string): string {
  return `zeson:module1:stage-one-publish-flow:${folderPath}`
}

function organizeStorageKeyFor(folderPath: string): string {
  return `zeson:module1:organize-draft:${folderPath}`
}

function createCompetitor(): CompetitorInfoInput {
  return {
    id: `competitor-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    title: '',
    link: '',
    screenshots: [],
    sellingPoints: '',
    description: '',
    notes: ''
  }
}

function initialFieldsFromRecognition(recognition: ProductRecognition): ProductInfoCandidateField[] {
  const recognitionMap: Partial<Record<ProductInfoFieldKey, string>> = {
    productChineseName: recognition.productName,
    englishProductName: recognition.productForm,
    productType: recognition.englishType,
    styleName: recognition.style,
    material: recognition.material,
    brand: recognition.brand,
    series: recognition.series,
    chassisCode: recognition.chassis
  }

  return fieldDefinitions.map((field) => ({
    key: field.key,
    label: field.label,
    candidate: recognitionMap[field.key] ?? '',
    evidence: recognitionMap[field.key] ? '来自当前产品文件夹基础识别，仍需结合竞品资料和人工确认。' : '等待 AI 根据竞品资料和图片补充。',
    confidence: recognitionMap[field.key] ? '中' : '低',
    status: '待确认'
  }))
}

function normalizeFields(fields: ProductInfoCandidateField[], recognition: ProductRecognition): ProductInfoCandidateField[] {
  const fallback = initialFieldsFromRecognition(recognition)
  const byKey = new Map(fields.map((field) => [field.key, field]))

  return fallback.map((field) => {
    const saved = byKey.get(field.key)

    if (!saved) {
      return field
    }

    return {
      ...field,
      ...saved,
      label: field.label,
      status: statusOptions.includes(saved.status ?? '待确认') ? saved.status : '待确认'
    }
  })
}

function productImages(scanResult: FolderScanResult | null): FolderScanResult['files'] {
  return scanResult?.files.filter((file) => file.type === 'image').slice(0, 12) ?? []
}

function buildConfirmedProductInfo(fields: ProductInfoCandidateField[]): ConfirmedProductInfo {
  const confirmed = fields.filter((field) => field.status === '已确认' && field.candidate.trim())

  return {
    values: Object.fromEntries(confirmed.map((field) => [field.key, field.candidate.trim()])),
    evidence: Object.fromEntries(confirmed.map((field) => [field.key, field.evidence.trim()]))
  }
}

function requiredUnconfirmedFields(fields: ProductInfoCandidateField[]): ProductInfoCandidateField[] {
  return fields.filter((field) => {
    const definition = fieldDefinitions.find((item) => item.key === field.key)
    return Boolean(definition?.requiredForProductInfo) && field.status !== '已确认'
  })
}

function loadOrganizedImageAssets(scanResult: FolderScanResult | null): OrganizedImageAsset[] {
  if (!scanResult) {
    return []
  }

  let entries: Record<string, { mainCategory?: string; recommendedUse?: string; content?: string; featured?: boolean }> = {}

  try {
    const raw = localStorage.getItem(organizeStorageKeyFor(scanResult.path))
    entries = raw ? (JSON.parse(raw).entries ?? {}) : {}
  } catch {
    entries = {}
  }

  return scanResult.files
    .filter((file) => file.type === 'image')
    .map((file) => ({
      originalName: file.name,
      path: file.path,
      sourceLabel: file.sourceLabel,
      category: entries[file.path]?.mainCategory,
      recommendedUse: entries[file.path]?.recommendedUse,
      content: entries[file.path]?.content,
      featured: Boolean(entries[file.path]?.featured)
    }))
}

function createEmptyPublication(): PublicationContent {
  return {
    titleEn: '',
    titleZh: '',
    attributes: Array.from({ length: CUSTOM_ATTRIBUTE_COUNT }, (_, index) => ({
      id: `attribute-${index + 1}`,
      nameEn: '',
      valueEn: '',
      nameZh: '',
      valueZh: ''
    })),
    bullets: Array.from({ length: PRODUCT_HIGHLIGHT_COUNT }, (_, index) => ({
      id: `bullet-${index + 1}`,
      textEn: '',
      textZh: ''
    })),
    keywordCoverage: [],
    missingFields: [],
    reviewStatus: '待审核',
    updatedAt: new Date().toISOString()
  }
}

function normalizePublicationContent(content?: PublicationContent): PublicationContent {
  const empty = createEmptyPublication()

  if (!content) {
    return empty
  }

  const attributes = Array.from({ length: CUSTOM_ATTRIBUTE_COUNT }, (_, index) => {
    const saved = content.attributes?.[index]
    return {
      id: saved?.id || `attribute-${index + 1}`,
      nameEn: saved?.nameEn ?? '',
      valueEn: saved?.valueEn ?? '',
      nameZh: saved?.nameZh ?? '',
      valueZh: saved?.valueZh ?? ''
    }
  })

  const bullets = Array.from({ length: PRODUCT_HIGHLIGHT_COUNT }, (_, index) => {
    const saved = content.bullets?.[index]
    return {
      id: saved?.id || `bullet-${index + 1}`,
      textEn: saved?.textEn ?? '',
      textZh: saved?.textZh ?? ''
    }
  })

  return {
    ...empty,
    ...content,
    attributes,
    bullets,
    keywordCoverage: Array.isArray(content.keywordCoverage) ? content.keywordCoverage : [],
    missingFields: Array.isArray(content.missingFields) ? content.missingFields : [],
    reviewStatus: content.reviewStatus === '已审核' ? '已审核' : '待审核',
    updatedAt: content.updatedAt || new Date().toISOString()
  }
}

function listingField(value: string | undefined, source: string, notes?: string, status: ListingFieldStatus = 'confirmed'): ListingRecordField {
  return {
    value: value?.trim() ? value.trim() : null,
    status: value?.trim() ? status : 'pending_confirmation',
    source,
    notes
  }
}

function splitHighlight(text: string): { title: string; content: string } {
  const [title, ...contentParts] = text.split(':')

  if (contentParts.length === 0) {
    return {
      title: text.trim() || 'Highlight',
      content: ''
    }
  }

  return {
    title: title.trim(),
    content: contentParts.join(':').trim()
  }
}

function publicationPlainText(content: PublicationContent): string {
  return [
    content.titleEn,
    content.titleZh,
    ...content.attributes.flatMap((attribute) => [attribute.nameEn, attribute.valueEn, attribute.nameZh, attribute.valueZh]),
    ...content.bullets.flatMap((bullet) => [bullet.textEn, bullet.textZh]),
    ...content.keywordCoverage.flatMap((keyword) => [keyword.keyword, keyword.usedIn])
  ]
    .join('\n')
    .trim()
}

function runSkillPrePublishChecks(
  confirmedProductInfo: ConfirmedProductInfo,
  publicationContent: PublicationContent,
  productInfoConfirmedAt: string
): PrePublishCheck[] {
  const checks: PrePublishCheck[] = []
  const confirmedText = Object.values(confirmedProductInfo.values).filter(Boolean).join('\n').toLowerCase()
  const publicationText = publicationPlainText(publicationContent)
  const requiredMissing = fieldDefinitions.filter((field) => field.requiredForProductInfo && !confirmedProductInfo.values[field.key]?.trim())
  const filledHighlights = publicationContent.bullets.filter((bullet) => bullet.textEn.trim() || bullet.textZh.trim())

  checks.push({
    name: '人工确认门槛',
    result: productInfoConfirmedAt && requiredMissing.length === 0 ? 'pass' : 'block',
    message:
      productInfoConfirmedAt && requiredMissing.length === 0
        ? '关键产品信息已经人工确认。'
        : `仍有 ${requiredMissing.length} 个关键产品信息未确认，不能生成正式发布资料包。`
  })

  checks.push({
    name: '标题长度',
    result: publicationContent.titleEn.trim().length > 0 && publicationContent.titleEn.length <= 128 ? 'pass' : 'block',
    message:
      publicationContent.titleEn.trim().length === 0
        ? '英文标题不能为空。'
        : publicationContent.titleEn.length <= 128
          ? `英文标题 ${publicationContent.titleEn.length} characters，符合 128 characters 限制。`
          : `英文标题 ${publicationContent.titleEn.length} characters，超过 128 characters。`
  })

  checks.push({
    name: '标题中文核对',
    result: publicationContent.titleZh.trim() ? 'pass' : 'block',
    message: publicationContent.titleZh.trim() ? '标题中文核对翻译已填写。' : '标题中文核对翻译不能为空。'
  })

  checks.push({
    name: '10条自定义属性',
    result:
      publicationContent.attributes.length === CUSTOM_ATTRIBUTE_COUNT &&
      publicationContent.attributes.every((item) => item.nameEn.trim() && item.valueEn.trim() && item.nameZh.trim() && item.valueZh.trim())
        ? 'pass'
        : 'block',
    message: '正式资料包必须包含 10 条已核对的自定义属性，且每条都有英文字段、英文值、中文字段和中文值。'
  })

  checks.push({
    name: 'PRODUCT HIGHLIGHTS',
    result:
      filledHighlights.length > 0 &&
      filledHighlights.length <= PRODUCT_HIGHLIGHT_COUNT &&
      filledHighlights.every((item) => item.textEn.includes(':') && item.textZh.trim())
        ? 'pass'
        : 'block',
    message:
      filledHighlights.length > PRODUCT_HIGHLIGHT_COUNT
        ? 'PRODUCT HIGHLIGHTS 不能超过 5 条。'
        : 'PRODUCT HIGHLIGHTS 最多 5 条，每条英文必须使用 "Title: Content" 格式，并提供中文核对。'
  })

  checks.push({
    name: '后台固定属性',
    result: 'warning',
    message: FIXED_ATTRIBUTE_NOTICE
  })

  const dryCarbon = /\bDry\s+Carbon\s+Fiber\b/i.test(publicationText)
  const realCarbon = /\bReal\s+Carbon\s+Fiber\b/i.test(publicationText)
  checks.push({
    name: '材质一致性',
    result: dryCarbon && realCarbon ? 'block' : 'pass',
    message: dryCarbon && realCarbon ? '发布内容同时出现 Dry Carbon Fiber 与 Real Carbon Fiber，需要人工统一材质。' : '未发现 Dry Carbon Fiber 与 Real Carbon Fiber 混写。'
  })

  const riskyClaims = guardedClaimPatterns
    .filter((claim) => claim.pattern.test(publicationText) && !confirmedText.includes(claim.label.toLowerCase()))
    .map((claim) => claim.label)

  checks.push({
    name: '未确认风险承诺',
    result: riskyClaims.length > 0 ? 'block' : 'pass',
    message:
      riskyClaims.length > 0
        ? `以下表达需要明确确认后才能写入正式内容：${riskyClaims.join('、')}。`
        : '未发现未确认的 OE/OEM、安装、工艺、质保、物流或服务承诺。'
  })

  return checks
}

function buildKeywordGroups(content: PublicationContent): ListingRecordKeywordGroup[] {
  const approved = content.keywordCoverage.filter((item) => item.covered).map((item) => item.keyword.trim()).filter(Boolean)
  const pending = content.keywordCoverage.filter((item) => !item.covered).map((item) => item.keyword.trim()).filter(Boolean)
  const risky = guardedClaimPatterns
    .filter((claim) => claim.pattern.test(publicationPlainText(content)))
    .map((claim) => claim.label)

  return [
    {
      category: '关键词覆盖清单',
      approved,
      pending,
      risky
    }
  ]
}

function buildListingRecord(confirmedProductInfo: ConfirmedProductInfo, publicationContent: PublicationContent, checks: PrePublishCheck[]): ListingRecord {
  const productIdentity: Record<string, ListingRecordField> = {
    brand: listingField('ZESON', '系统品牌', 'ZESON 自有发品规则默认品牌')
  }

  for (const definition of fieldDefinitions) {
    const listingKey = listingIdentityKeyMap[definition.key]

    if (!listingKey) {
      continue
    }

    productIdentity[listingKey] = listingField(
      confirmedProductInfo.values[definition.key],
      '人工确认产品信息',
      confirmedProductInfo.evidence[definition.key]
    )
  }

  const blockingChecks = checks.filter((check) => check.result === 'block')

  return {
    product_identity: productIdentity,
    title: {
      english: publicationContent.titleEn.trim(),
      character_count: publicationContent.titleEn.length,
      chinese_translation: publicationContent.titleZh.trim(),
      status: blockingChecks.length > 0 ? 'conflict' : 'confirmed',
      risk_notes: blockingChecks.map((check) => check.message).join('；')
    },
    fixed_attributes: [],
    custom_attributes: publicationContent.attributes.slice(0, CUSTOM_ATTRIBUTE_COUNT).map((attribute) => ({
      name: attribute.nameEn.trim(),
      field: listingField(attribute.valueEn, 'AI生成后人工审核', `${attribute.nameZh}：${attribute.valueZh}`)
    })),
    product_highlights: publicationContent.bullets
      .filter((bullet) => bullet.textEn.trim() || bullet.textZh.trim())
      .slice(0, PRODUCT_HIGHLIGHT_COUNT)
      .map((bullet) => {
        const highlight = splitHighlight(bullet.textEn)
        return {
          title: highlight.title,
          content: highlight.content,
          status: blockingChecks.length > 0 ? 'conflict' : 'confirmed',
          chinese_review: bullet.textZh.trim(),
          risk_notes: highlight.content ? undefined : '英文内容未按 Title: Content 格式填写。'
        }
      }),
    keywords: buildKeywordGroups(publicationContent),
    validation: {
      publishable: publicationContent.reviewStatus === '已审核' && blockingChecks.length === 0,
      checks
    }
  }
}

function buildPackagePreview(
  confirmedProductInfo: ConfirmedProductInfo,
  publicationContent: PublicationContent,
  imageAssets: OrganizedImageAsset[],
  productInfoConfirmedAt: string
): PublishPackagePreview {
  const checks = runSkillPrePublishChecks(confirmedProductInfo, publicationContent, productInfoConfirmedAt)
  const validation = {
    publishable: publicationContent.reviewStatus === '已审核' && !checks.some((check) => check.result === 'block'),
    checks
  }

  return {
    packageId: `zeson-package-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    generatedAt: new Date().toISOString(),
    skillRuleSet: {
      name: 'zeson-alibaba-listing-content',
      appliedRules: skillAppliedRules
    },
    confirmedProductInfo,
    publicationContent,
    listingRecord: buildListingRecord(confirmedProductInfo, publicationContent, checks),
    fixedAttributeNotice: FIXED_ATTRIBUTE_NOTICE,
    prePublishValidation: validation,
    imageAssets,
    reviewRecords: {
      productInfoConfirmedAt,
      publicationReviewedAt: publicationContent.updatedAt
    },
    pendingPublishRecord: {
      status: '待发布',
      target: '阿里国际站后台自动填充插件',
      note: '当前资料包仅作为后续自动填充插件读取输入，不执行自动发布。'
    }
  }
}

function downloadJson(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function readImageFile(file: File): Promise<CompetitorScreenshot> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve({
        id: `screenshot-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        name: file.name,
        type: file.type || 'image/*',
        dataUrl: String(reader.result)
      })
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export default function ProductInfoVerificationPage({
  aiReady,
  aiStatus,
  aiStatusMessage,
  recognition,
  scanResult
}: ProductInfoVerificationPageProps): ReactElement {
  const [competitors, setCompetitors] = useState<CompetitorInfoInput[]>([createCompetitor()])
  const [fields, setFields] = useState<ProductInfoCandidateField[]>(() => initialFieldsFromRecognition(recognition))
  const [aiFields, setAIFields] = useState<ProductInfoCandidateField[]>([])
  const [supplierQuestions, setSupplierQuestions] = useState<SupplierQuestion[]>([])
  const [productInfoSummary, setProductInfoSummary] = useState('')
  const [productInfoConfirmedAt, setProductInfoConfirmedAt] = useState('')
  const [publicationContent, setPublicationContent] = useState<PublicationContent>(createEmptyPublication)
  const [publicationSummary, setPublicationSummary] = useState('')
  const [packagePreview, setPackagePreview] = useState<PublishPackagePreview | null>(null)
  const [notice, setNotice] = useState('')
  const [isExtracting, setIsExtracting] = useState(false)
  const [isGeneratingContent, setIsGeneratingContent] = useState(false)

  const imagesForAI = useMemo(() => productImages(scanResult), [scanResult])
  const organizedImages = useMemo(() => loadOrganizedImageAssets(scanResult), [scanResult])
  const confirmedProductInfo = useMemo(() => buildConfirmedProductInfo(fields), [fields])
  const unconfirmedRequired = useMemo(() => requiredUnconfirmedFields(fields), [fields])
  const confirmedCount = fields.filter((field) => field.status === '已确认').length
  const canGeneratePublication = Boolean(productInfoConfirmedAt) && Object.keys(confirmedProductInfo.values).length > 0
  const prePublishChecks = useMemo(
    () => runSkillPrePublishChecks(confirmedProductInfo, normalizePublicationContent(publicationContent), productInfoConfirmedAt),
    [confirmedProductInfo, publicationContent, productInfoConfirmedAt]
  )

  useEffect(() => {
    if (!scanResult) {
      setCompetitors([createCompetitor()])
      setFields(initialFieldsFromRecognition(recognition))
      setAIFields([])
      setSupplierQuestions([])
      setProductInfoSummary('')
      setProductInfoConfirmedAt('')
      setPublicationContent(createEmptyPublication())
      setPublicationSummary('')
      setPackagePreview(null)
      setNotice('')
      return
    }

    const raw = localStorage.getItem(storageKeyFor(scanResult.path))

    if (!raw) {
      setCompetitors([createCompetitor()])
      setFields(initialFieldsFromRecognition(recognition))
      setAIFields([])
      setSupplierQuestions([])
      setProductInfoSummary('')
      setProductInfoConfirmedAt('')
      setPublicationContent(createEmptyPublication())
      setPublicationSummary('')
      setPackagePreview(null)
      return
    }

    try {
      const saved = JSON.parse(raw) as SavedStageOneData
      setCompetitors(saved.competitors?.length ? saved.competitors : [createCompetitor()])
      setFields(normalizeFields(saved.fields ?? [], recognition))
      setAIFields(normalizeFields(saved.aiFields ?? [], recognition))
      setSupplierQuestions(Array.isArray(saved.supplierQuestions) ? saved.supplierQuestions : [])
      setProductInfoSummary(saved.productInfoSummary ?? '')
      setProductInfoConfirmedAt(saved.productInfoConfirmedAt ?? '')
      setPublicationContent(normalizePublicationContent(saved.publicationContent))
      setPublicationSummary(saved.publicationSummary ?? '')
      setPackagePreview(saved.packagePreview ?? null)
    } catch {
      setCompetitors([createCompetitor()])
      setFields(initialFieldsFromRecognition(recognition))
      setAIFields([])
      setSupplierQuestions([])
      setProductInfoSummary('')
      setProductInfoConfirmedAt('')
      setPublicationContent(createEmptyPublication())
      setPublicationSummary('')
      setPackagePreview(null)
    }
  }, [recognition, scanResult])

  function saveStageData(next?: Partial<SavedStageOneData>, silent = false): void {
    if (!scanResult) {
      setNotice('请先导入产品素材。')
      return
    }

    const payload: SavedStageOneData = {
      folderPath: scanResult.path,
      updatedAt: new Date().toISOString(),
      competitors,
      aiFields,
      fields,
      supplierQuestions,
      productInfoSummary,
      productInfoConfirmedAt,
        publicationContent: normalizePublicationContent(publicationContent),
      publicationSummary,
      packagePreview,
      ...next
    }

    localStorage.setItem(storageKeyFor(scanResult.path), JSON.stringify(payload))

    if (!silent) {
      setNotice('当前第一阶段资料已保存到本机。')
    }
  }

  function updateCompetitor(id: string, patch: Partial<CompetitorInfoInput>): void {
    setCompetitors((current) => current.map((competitor) => (competitor.id === id ? { ...competitor, ...patch } : competitor)))
  }

  function addCompetitor(): void {
    setCompetitors((current) => [...current, createCompetitor()])
  }

  function removeCompetitor(id: string): void {
    setCompetitors((current) => (current.length > 1 ? current.filter((competitor) => competitor.id !== id) : current))
  }

  async function addScreenshots(competitorId: string, fileList: FileList | null): Promise<void> {
    if (!fileList?.length) {
      return
    }

    const screenshots = await Promise.all(Array.from(fileList).filter((file) => file.type.startsWith('image/')).map(readImageFile))
    setCompetitors((current) =>
      current.map((competitor) =>
        competitor.id === competitorId ? { ...competitor, screenshots: [...competitor.screenshots, ...screenshots].slice(0, 6) } : competitor
      )
    )
  }

  function removeScreenshot(competitorId: string, screenshotId: string): void {
    setCompetitors((current) =>
      current.map((competitor) =>
        competitor.id === competitorId
          ? { ...competitor, screenshots: competitor.screenshots.filter((screenshot) => screenshot.id !== screenshotId) }
          : competitor
      )
    )
  }

  function updateField(key: ProductInfoFieldKey, patch: Partial<ProductInfoCandidateField>): void {
    setFields((current) => current.map((field) => (field.key === key ? { ...field, ...patch } : field)))
    setProductInfoConfirmedAt('')
    setPackagePreview(null)
  }

  async function runAIExtraction(): Promise<void> {
    if (!scanResult) {
      setNotice('请先导入产品素材。')
      return
    }

    if (!window.zeson) {
      setNotice('请在 Electron 桌面端使用 AI 分析。')
      return
    }

    if (!aiReady) {
      setNotice(aiStatusMessage || '请先完成 AI 连接测试。')
      return
    }

    const validCompetitors = competitors.filter((competitor) => competitor.title.trim() || competitor.sellingPoints.trim() || competitor.description.trim())

    if (validCompetitors.length === 0) {
      setNotice('请至少录入一个竞品标题、卖点或详情描述。')
      return
    }

    if (imagesForAI.length === 0) {
      setNotice('当前产品没有可用于 AI 分析的图片素材。')
      return
    }

    setIsExtracting(true)
    setNotice('正在结合本品素材和竞品资料生成候选产品信息...')

    try {
      const result = await window.zeson.extractProductInfoWithAI({
        recognition,
        competitors: validCompetitors,
        files: imagesForAI
      })

      if (!result.ok) {
        setNotice(result.detail ? `${result.message} ${result.detail}` : result.message)
        return
      }

      const nextFields = normalizeFields(result.fields, recognition)
      setFields(nextFields)
      setAIFields(nextFields)
      setSupplierQuestions(result.supplierQuestions)
      setProductInfoSummary(result.summary)
      setProductInfoConfirmedAt('')
      setPublicationContent(createEmptyPublication())
      setPublicationSummary('')
      setPackagePreview(null)
      saveStageData(
        {
          competitors,
          aiFields: nextFields,
          fields: nextFields,
          supplierQuestions: result.supplierQuestions,
          productInfoSummary: result.summary,
          productInfoConfirmedAt: '',
          publicationContent: createEmptyPublication(),
          publicationSummary: '',
          packagePreview: undefined
        },
        true
      )
      setNotice('AI 已生成候选产品信息，请人工逐项确认。')
    } finally {
      setIsExtracting(false)
    }
  }

  function restoreAIFields(): void {
    if (aiFields.length === 0) {
      setNotice('当前还没有可恢复的 AI 候选结果。')
      return
    }

    setFields(aiFields)
    setProductInfoConfirmedAt('')
    setPackagePreview(null)
    setNotice('已恢复为本轮 AI 候选结果。')
  }

  function confirmProductInfo(): void {
    if (unconfirmedRequired.length > 0) {
      setNotice(`还有 ${unconfirmedRequired.length} 个关键字段未确认，不能进入发布内容生成。`)
      return
    }

    const confirmedAt = new Date().toISOString()
    setProductInfoConfirmedAt(confirmedAt)
    saveStageData({ productInfoConfirmedAt: confirmedAt }, true)
    setNotice('产品关键信息已确认，可以生成发布内容。')
  }

  function updatePublicationContent(patch: Partial<PublicationContent>): void {
    setPublicationContent((current) => ({
      ...current,
      ...patch,
      reviewStatus: '待审核',
      updatedAt: new Date().toISOString()
    }))
    setPackagePreview(null)
  }

  function updateAttribute(id: string, patch: Partial<PublicationAttribute>): void {
    updatePublicationContent({
      attributes: publicationContent.attributes.map((item) => (item.id === id ? { ...item, ...patch } : item))
    })
  }

  function updateBullet(id: string, patch: Partial<PublicationBullet>): void {
    updatePublicationContent({
      bullets: publicationContent.bullets.map((item) => (item.id === id ? { ...item, ...patch } : item))
    })
  }

  function updateKeyword(index: number, patch: Partial<KeywordCoverageItem>): void {
    updatePublicationContent({
      keywordCoverage: publicationContent.keywordCoverage.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item))
    })
  }

  async function generatePublicationContent(): Promise<void> {
    if (!window.zeson) {
      setNotice('请在 Electron 桌面端生成发布内容。')
      return
    }

    if (!aiReady) {
      setNotice(aiStatusMessage || '请先完成 AI 连接测试。')
      return
    }

    if (!canGeneratePublication) {
      setNotice('请先确认产品关键信息。')
      return
    }

    setIsGeneratingContent(true)
    setNotice('正在根据已确认信息生成阿里国际站发布内容...')

    try {
      const result = await window.zeson.generatePublicationContentWithAI({
        recognition,
        confirmedProductInfo
      })

      if (!result.ok) {
        setNotice(result.detail ? `${result.message} ${result.detail}` : result.message)
        return
      }

      const nextContent = normalizePublicationContent({
        ...result.content,
        reviewStatus: '待审核',
        updatedAt: new Date().toISOString()
      })
      setPublicationContent(nextContent)
      setPublicationSummary(result.summary)
      setPackagePreview(null)
      saveStageData({ publicationContent: nextContent, publicationSummary: result.summary, packagePreview: undefined }, true)
      setNotice('发布内容已生成，请人工审核并可直接修改。')
    } finally {
      setIsGeneratingContent(false)
    }
  }

  function markPublicationReviewed(): void {
    const normalizedContent = normalizePublicationContent(publicationContent)
    const checks = runSkillPrePublishChecks(confirmedProductInfo, normalizedContent, productInfoConfirmedAt)
    const blockingChecks = checks.filter((check) => check.result === 'block')

    if (blockingChecks.length > 0) {
      setNotice(`发布前校验未通过：${blockingChecks[0].message}`)
      return
    }

    const reviewedContent: PublicationContent = {
      ...normalizedContent,
      reviewStatus: '已审核',
      updatedAt: new Date().toISOString()
    }
    const nextPackage = buildPackagePreview(confirmedProductInfo, reviewedContent, organizedImages, productInfoConfirmedAt)
    setPublicationContent(reviewedContent)
    setPackagePreview(nextPackage)
    saveStageData({ publicationContent: reviewedContent, packagePreview: nextPackage }, true)
    setNotice('发布内容已审核，标准发布资料包已生成。')
  }

  async function copyPackage(): Promise<void> {
    const payload = packagePreview ?? buildPackagePreview(confirmedProductInfo, publicationContent, organizedImages, productInfoConfirmedAt)
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
    setNotice('已复制标准发布资料包 JSON。')
  }

  return (
    <div className="product-info-page">
      <section className="card product-info-input-card">
        <div className="section-title-row">
          <div>
            <p className="eyebrow">步骤 3 · 第一阶段核心流程</p>
            <h2>竞品资料输入与产品信息核验</h2>
            <p>先录入竞品资料，再让 AI 结合本品素材生成候选信息；所有关键字段必须人工确认。</p>
          </div>
          <div className="info-chip">本品分析图片：{imagesForAI.length} 张</div>
        </div>

        <div className="competitor-list">
          {competitors.map((competitor, index) => (
            <article className="competitor-card" key={competitor.id}>
              <div className="field-card-head">
                <strong>竞品 {index + 1}</strong>
                <button className="icon-text-button" disabled={competitors.length === 1} onClick={() => removeCompetitor(competitor.id)} type="button">
                  <Trash2 size={15} />
                  删除
                </button>
              </div>
              <div className="competitor-input-grid">
                <label>
                  <span>竞品标题</span>
                  <textarea
                    onChange={(event) => updateCompetitor(competitor.id, { title: event.target.value })}
                    placeholder="例如：For BMW 3 Series G20 G28 CS Style Carbon Fiber Hood 2019-2022"
                    value={competitor.title}
                  />
                </label>
                <label>
                  <span>竞品链接（预留）</span>
                  <textarea
                    onChange={(event) => updateCompetitor(competitor.id, { link: event.target.value })}
                    placeholder="第一版不自动抓取网页，可先粘贴链接备用"
                    value={competitor.link}
                  />
                </label>
                <label>
                  <span>竞品卖点文字</span>
                  <textarea
                    onChange={(event) => updateCompetitor(competitor.id, { sellingPoints: event.target.value })}
                    placeholder="粘贴竞品 bullet points、核心卖点、材质说明"
                    value={competitor.sellingPoints}
                  />
                </label>
                <label>
                  <span>竞品详情描述文字</span>
                  <textarea
                    onChange={(event) => updateCompetitor(competitor.id, { description: event.target.value })}
                    placeholder="粘贴适配年份、底盘代码、LCI/Pre-LCI、包围限制、安装说明等"
                    value={competitor.description}
                  />
                </label>
              </div>
              <label className="full-width-field">
                <span>备注</span>
                <textarea
                  onChange={(event) => updateCompetitor(competitor.id, { notes: event.target.value })}
                  placeholder="记录你自己看到的疑点或供应商口径"
                  value={competitor.notes}
                />
              </label>
              <div className="screenshot-upload-row">
                <label className="upload-screenshot-button">
                  <ImagePlus size={16} />
                  上传竞品截图
                  <input accept="image/*" multiple onChange={(event) => void addScreenshots(competitor.id, event.target.files)} type="file" />
                </label>
                <span>最多保留 6 张截图，仅用于本机预览和 AI 分析。</span>
              </div>
              {competitor.screenshots.length > 0 ? (
                <div className="competitor-screenshot-grid">
                  {competitor.screenshots.map((screenshot) => (
                    <div className="competitor-screenshot" key={screenshot.id}>
                      <img alt={screenshot.name} src={screenshot.dataUrl} />
                      <button onClick={() => removeScreenshot(competitor.id, screenshot.id)} type="button">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </article>
          ))}
        </div>

        <div className="product-info-actions">
          <button className="secondary-action" onClick={addCompetitor} type="button">
            <Plus size={16} />
            新增竞品
          </button>
          <button className="primary-action" disabled={isExtracting || !scanResult || !aiReady} onClick={runAIExtraction} type="button">
            <Sparkles size={16} />
            {isExtracting ? 'AI 分析中' : 'AI 生成候选产品信息'}
          </button>
          <button className="secondary-action" disabled={!scanResult} onClick={() => saveStageData()} type="button">
            <Save size={16} />
            保存当前资料
          </button>
          <button className="secondary-action" disabled={aiFields.length === 0} onClick={restoreAIFields} type="button">
            <RotateCcw size={16} />
            恢复 AI 候选
          </button>
        </div>

        {!aiReady ? <div className="notice warning">{aiStatus === 'success' ? '' : aiStatusMessage || '请先完成 AI 连接测试。'}</div> : null}
        {notice ? <div className="notice">{notice}</div> : null}
      </section>

      <section className="card verification-card">
        <div className="section-title-row">
          <div>
            <h3>AI 候选产品信息卡</h3>
            <p>未确认、待补充、不采用的字段不会进入正式发布内容。</p>
          </div>
          <div className="verification-summary">
            <span>已确认：{confirmedCount}</span>
            <span>关键未确认：{unconfirmedRequired.length}</span>
          </div>
        </div>

        {productInfoSummary ? <div className="ai-summary-box">{productInfoSummary}</div> : null}

        <div className="verification-field-grid">
          {fields.map((field) => (
            <article className={`verification-field-card status-${field.status}`} key={field.key}>
              <div className="field-card-head">
                <strong>{field.label}</strong>
                <span>{field.confidence}可信度</span>
              </div>
              <label>
                <span>AI候选结果 / 人工修正</span>
                <input onChange={(event) => updateField(field.key, { candidate: event.target.value })} value={field.candidate} />
              </label>
              <label>
                <span>判断依据</span>
                <textarea onChange={(event) => updateField(field.key, { evidence: event.target.value })} value={field.evidence} />
              </label>
              <label>
                <span>人工确认状态</span>
                <select onChange={(event) => updateField(field.key, { status: event.target.value as ProductInfoConfirmStatus })} value={field.status}>
                  {statusOptions.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </label>
              <div className="formal-state">
                {field.status === '已确认' ? (
                  <>
                    <CheckCircle2 size={15} />
                    可用于正式资料
                  </>
                ) : (
                  <>
                    <AlertTriangle size={15} />
                    不进入正式资料
                  </>
                )}
              </div>
            </article>
          ))}
        </div>

        <div className="product-info-actions">
          <button className="primary-action" disabled={unconfirmedRequired.length > 0} onClick={confirmProductInfo} type="button">
            <CheckCircle2 size={16} />
            确认产品信息
          </button>
          {productInfoConfirmedAt ? <span className="confirmed-note">产品信息已确认：{new Date(productInfoConfirmedAt).toLocaleString()}</span> : null}
        </div>
      </section>

      <section className="card supplier-question-card">
        <div className="section-title-row">
          <div>
            <h3>需要向供应商确认的问题清单</h3>
            <p>优先确认年份、底盘、LCI、包围兼容、不适配范围和材质。</p>
          </div>
          <ClipboardList size={20} />
        </div>
        {supplierQuestions.length === 0 ? (
          <div className="empty-state compact">AI 尚未生成供应商确认问题。</div>
        ) : (
          <div className="supplier-question-list">
            {supplierQuestions.map((question, index) => (
              <article className="supplier-question-item" key={question.id || index}>
                <strong>{index + 1}. {question.question}</strong>
                <p>{question.reason}</p>
                <span>
                  关联字段：
                  {question.relatedFields.length > 0
                    ? question.relatedFields.map((key) => fieldDefinitions.find((field) => field.key === key)?.label ?? key).join(' / ')
                    : '未指定'}
                </span>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="card formal-preview-card">
        <div className="section-title-row">
          <div>
            <h3>AI 生成发布内容</h3>
            <p>按 ZESON Skill 规则，只使用已确认产品信息生成标题、10 条自定义属性、最多 5 条 PRODUCT HIGHLIGHTS 和关键词覆盖清单。</p>
          </div>
          <button className="primary-action" disabled={isGeneratingContent || !canGeneratePublication || !aiReady} onClick={generatePublicationContent} type="button">
            <Sparkles size={16} />
            {isGeneratingContent ? '生成中' : '生成发布内容'}
          </button>
        </div>

        {publicationSummary ? <div className="ai-summary-box">{publicationSummary}</div> : null}

        <div className="publication-editor">
          <label>
            <span>国际站英文标题</span>
            <textarea onChange={(event) => updatePublicationContent({ titleEn: event.target.value })} value={publicationContent.titleEn} />
          </label>
          <label>
            <span>标题中文核对翻译</span>
            <textarea onChange={(event) => updatePublicationContent({ titleZh: event.target.value })} value={publicationContent.titleZh} />
          </label>
        </div>

        <div className="publication-table">
          <h4>10条自定义属性及中文核对</h4>
          {publicationContent.attributes.map((attribute, index) => (
            <div className="publication-row four-cols" key={attribute.id}>
              <input onChange={(event) => updateAttribute(attribute.id, { nameEn: event.target.value })} placeholder={`Attribute ${index + 1}`} value={attribute.nameEn} />
              <input onChange={(event) => updateAttribute(attribute.id, { valueEn: event.target.value })} placeholder="English value" value={attribute.valueEn} />
              <input onChange={(event) => updateAttribute(attribute.id, { nameZh: event.target.value })} placeholder="中文属性" value={attribute.nameZh} />
              <input onChange={(event) => updateAttribute(attribute.id, { valueZh: event.target.value })} placeholder="中文值" value={attribute.valueZh} />
            </div>
          ))}
        </div>

        <div className="publication-table">
          <h4>PRODUCT HIGHLIGHTS（最多5条）及中文核对</h4>
          {publicationContent.bullets.map((bullet, index) => (
            <div className="publication-row two-cols" key={bullet.id}>
              <textarea onChange={(event) => updateBullet(bullet.id, { textEn: event.target.value })} placeholder={`Title: Content ${index + 1}`} value={bullet.textEn} />
              <textarea onChange={(event) => updateBullet(bullet.id, { textZh: event.target.value })} placeholder="中文核对翻译" value={bullet.textZh} />
            </div>
          ))}
        </div>

        <div className="publication-table">
          <h4>关键词覆盖清单</h4>
          {publicationContent.keywordCoverage.length === 0 ? <div className="empty-state compact">暂未生成关键词覆盖清单。</div> : null}
          {publicationContent.keywordCoverage.map((keyword, index) => (
            <div className="publication-row three-cols" key={`${keyword.keyword}-${index}`}>
              <input onChange={(event) => updateKeyword(index, { keyword: event.target.value })} placeholder="keyword" value={keyword.keyword} />
              <input onChange={(event) => updateKeyword(index, { usedIn: event.target.value })} placeholder="used in" value={keyword.usedIn} />
              <label className="inline-check">
                <input checked={keyword.covered} onChange={(event) => updateKeyword(index, { covered: event.target.checked })} type="checkbox" />
                已覆盖
              </label>
            </div>
          ))}
        </div>

        <div className="missing-field-box">
          <strong>仍缺少的发布字段提醒</strong>
          {publicationContent.missingFields.length === 0 ? <p>暂无提醒。</p> : <ul>{publicationContent.missingFields.map((item) => <li key={item}>{item}</li>)}</ul>}
        </div>

        <div className="prepublish-check-list">
          <strong>发布前校验</strong>
          {prePublishChecks.map((check) => (
            <div className={`prepublish-check-item result-${check.result}`} key={check.name}>
              <span>{check.name}</span>
              <p>{check.message}</p>
            </div>
          ))}
        </div>

        <div className="product-info-actions">
          <button className="primary-action" disabled={!canGeneratePublication || publicationContent.reviewStatus === '已审核'} onClick={markPublicationReviewed} type="button">
            <PackageCheck size={16} />
            标记发布内容已审核
          </button>
          <span className="confirmed-note">当前状态：{publicationContent.reviewStatus}</span>
        </div>
      </section>

      <section className="card formal-preview-card">
        <div className="section-title-row">
          <div>
            <h3>标准发布资料包</h3>
            <p>发布内容审核后自动生成，包含 ZESON Skill 规则、字段状态、来源和发布前校验结果。</p>
          </div>
          <div className="product-info-actions compact-actions">
            <button className="secondary-action" disabled={!packagePreview} onClick={() => void copyPackage()} type="button">
              <Copy size={16} />
              复制 JSON
            </button>
            <button className="secondary-action" disabled={!packagePreview} onClick={() => downloadJson('ZESON标准发布资料包.json', packagePreview)} type="button">
              <Download size={16} />
              导出 JSON
            </button>
          </div>
        </div>

        {packagePreview ? (
          <pre className="formal-json-preview">{JSON.stringify(packagePreview, null, 2)}</pre>
        ) : (
          <div className="empty-state compact">
            <FileArchive size={22} />
            发布内容审核后生成标准发布资料包。
          </div>
        )}
      </section>
    </div>
  )
}
