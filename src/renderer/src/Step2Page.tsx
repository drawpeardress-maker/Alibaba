import {
  CheckCircle2,
  ClipboardList,
  Eye,
  FileQuestion,
  Image,
  PackageCheck,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Video
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type {
  AIConnectionStatus,
  AIImageAnalysis,
  AssetFile,
  FolderScanResult,
  GlobalSelectionCandidate,
  GlobalSelectionGroup,
  GlobalSelectionItem,
  GlobalSelectionPriority,
  ProductRecognition
} from '../../shared/types'
import { ImagePreviewDialog } from './ImagePreviewDialog'

type MainCategory =
  | '装车效果图'
  | '产品单体图'
  | '产品细节图'
  | '客户反馈图'
  | '视频素材'
  | '待人工确认素材'
  | '不建议使用素材'

type RecommendedUse = '首图候选' | '主图候选' | '详情页候选' | '视频候选' | '暂不使用'
type CategoryFilter = '全部' | MainCategory
type UseFilter = '全部用途' | RecommendedUse

interface OrganizeDraftEntry {
  mainCategory: MainCategory
  content: string
  recommendedUse: RecommendedUse
  featured: boolean
  needsReview: boolean
  transparentCutout: boolean
  ai?: {
    status: 'suggested' | 'failed'
    reason: string
    confidence: '高' | '中' | '低'
    analyzedAt: string
  }
}

interface SavedDraft {
  folderPath: string
  updatedAt: string
  entries: Record<string, OrganizeDraftEntry>
}

interface SavedGlobalSelection {
  folderPath: string
  updatedAt: string
  aiSelections: Record<string, GlobalSelectionItem>
  selections: Record<string, GlobalSelectionItem>
  summary: string
  confirmed: boolean
}

interface NamedAsset {
  file: AssetFile
  entry: OrganizeDraftEntry
  outputName: string
  sequence: string
  hasContent: boolean
}

interface Step2PageProps {
  aiReady: boolean
  aiStatus: AIConnectionStatus
  aiStatusMessage: string
  recognition: ProductRecognition
  scanResult: FolderScanResult | null
}

interface AIProgress {
  total: number
  current: number
  success: number
  failed: number
  pending: number
  running: boolean
  stopping: boolean
  message: string
  abortReason?: string
}

const mainCategories: MainCategory[] = [
  '装车效果图',
  '产品单体图',
  '产品细节图',
  '客户反馈图',
  '视频素材',
  '待人工确认素材',
  '不建议使用素材'
]

const recommendedUses: RecommendedUse[] = ['首图候选', '主图候选', '详情页候选', '视频候选', '暂不使用']

const globalSelectionGroups: GlobalSelectionGroup[] = [
  '首图核心装车素材',
  '主图装车备选素材',
  '产品单体核心素材',
  '产品细节核心素材',
  '详情补充素材',
  '已淘汰素材'
]
const globalSelectionPriorities: GlobalSelectionPriority[] = ['P1', 'P2', 'P3']
const module2PreferredGroups = new Set<GlobalSelectionGroup>([
  '首图核心装车素材',
  '主图装车备选素材',
  '产品单体核心素材',
  '产品细节核心素材'
])

const packageFolders: Array<{ category?: MainCategory; name: string }> = [
  { name: '00_素材分析记录' },
  { category: '装车效果图', name: '01_装车效果图' },
  { category: '产品单体图', name: '02_产品单体图' },
  { category: '产品细节图', name: '03_产品细节图' },
  { category: '客户反馈图', name: '04_客户反馈图' },
  { category: '视频素材', name: '05_视频素材' },
  { category: '待人工确认素材', name: '06_待人工确认素材' },
  { category: '不建议使用素材', name: '07_不建议使用素材' },
  { name: '08_做图精选素材' }
]

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function getMediaItems(scanResult: FolderScanResult): AssetFile[] {
  return scanResult.files.filter((file) => file.type === 'image' || file.type === 'video')
}

function defaultEntryFor(file: AssetFile): OrganizeDraftEntry {
  if (file.type === 'video') {
    return {
      mainCategory: '视频素材',
      content: '',
      recommendedUse: '视频候选',
      featured: false,
      needsReview: false,
      transparentCutout: false
    }
  }

  if (file.sourceLabel.includes('客户反馈图') || file.relativePath.includes('客户反馈图')) {
    return {
      mainCategory: '客户反馈图',
      content: '',
      recommendedUse: '详情页候选',
      featured: false,
      needsReview: false,
      transparentCutout: false
    }
  }

  return {
    mainCategory: '待人工确认素材',
    content: '',
    recommendedUse: '详情页候选',
    featured: false,
    needsReview: true,
    transparentCutout: false
  }
}

function createDefaultDraft(files: AssetFile[]): Record<string, OrganizeDraftEntry> {
  return Object.fromEntries(files.map((file) => [file.path, defaultEntryFor(file)]))
}

function storageKeyFor(folderPath: string): string {
  return `zeson:module1:organize-draft:${folderPath}`
}

function selectionStorageKeyFor(folderPath: string): string {
  return `zeson:module1:global-image-selection:${folderPath}`
}

function loadSavedDraft(folderPath: string, files: AssetFile[]): Record<string, OrganizeDraftEntry> {
  const defaults = createDefaultDraft(files)
  const raw = localStorage.getItem(storageKeyFor(folderPath))

  if (!raw) {
    return defaults
  }

  try {
    const saved = JSON.parse(raw) as SavedDraft
    const merged = { ...defaults }

    for (const file of files) {
      if (saved.entries[file.path]) {
        merged[file.path] = {
          ...defaults[file.path],
          ...saved.entries[file.path],
          transparentCutout: file.type === 'image' ? saved.entries[file.path].transparentCutout : false
        }
      }
    }

    return merged
  } catch {
    return defaults
  }
}

function persistDraft(folderPath: string, entries: Record<string, OrganizeDraftEntry>): void {
  const payload: SavedDraft = {
    folderPath,
    updatedAt: new Date().toISOString(),
    entries
  }

  localStorage.setItem(storageKeyFor(folderPath), JSON.stringify(payload))
}

function normalizeSelectionItem(item: GlobalSelectionItem): GlobalSelectionItem {
  const group = globalSelectionGroups.includes(item.group) ? item.group : '已淘汰素材'

  return {
    fileId: item.fileId,
    group,
    priority: globalSelectionPriorities.includes(item.priority) ? item.priority : 'P3',
    reason: item.reason || '待确认精选理由',
    module2Preferred: group === '已淘汰素材' ? false : Boolean(item.module2Preferred),
    keepForReview: Boolean(item.keepForReview)
  }
}

function loadSavedSelection(folderPath: string, files: AssetFile[]): SavedGlobalSelection | null {
  const raw = localStorage.getItem(selectionStorageKeyFor(folderPath))

  if (!raw) {
    return null
  }

  try {
    const saved = JSON.parse(raw) as SavedGlobalSelection
    const validPaths = new Set(files.map((file) => file.path))
    const aiSelections: Record<string, GlobalSelectionItem> = {}
    const selections: Record<string, GlobalSelectionItem> = {}

    for (const [fileId, item] of Object.entries(saved.aiSelections ?? {})) {
      if (validPaths.has(fileId)) {
        aiSelections[fileId] = normalizeSelectionItem({ ...item, fileId })
      }
    }

    for (const [fileId, item] of Object.entries(saved.selections ?? {})) {
      if (validPaths.has(fileId)) {
        selections[fileId] = normalizeSelectionItem({ ...item, fileId })
      }
    }

    return {
      folderPath,
      updatedAt: saved.updatedAt,
      aiSelections,
      selections,
      summary: saved.summary || '',
      confirmed: Boolean(saved.confirmed)
    }
  } catch {
    return null
  }
}

function persistSelection(folderPath: string, payload: SavedGlobalSelection): void {
  localStorage.setItem(selectionStorageKeyFor(folderPath), JSON.stringify({ ...payload, folderPath, updatedAt: new Date().toISOString() }))
}

function sanitizeFilePart(value: string): string {
  return value
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '')
}

function categoryPrefix(category: MainCategory, content: string): string {
  if (category === '装车效果图') {
    return '装车效果'
  }

  if (category === '产品单体图') {
    return '产品单体'
  }

  if (category === '产品细节图') {
    return '产品细节'
  }

  if (category === '客户反馈图') {
    return '客户反馈'
  }

  if (category === '视频素材') {
    if (/细节|纹路|结构|背面|散热|边缘/.test(content)) {
      return '细节视频'
    }

    if (/装车|车辆|车头|户外|展示/.test(content)) {
      return '装车视频'
    }

    return '视频素材'
  }

  if (category === '不建议使用素材') {
    return '不建议使用'
  }

  return '待确认'
}

function outputExtension(file: AssetFile, entry: OrganizeDraftEntry): string {
  if (file.type === 'video') {
    return file.extension.toLowerCase()
  }

  if (entry.mainCategory === '产品单体图' && entry.transparentCutout) {
    return 'png'
  }

  return 'jpg'
}

function buildNamedAssets(files: AssetFile[], draftEntries: Record<string, OrganizeDraftEntry>): NamedAsset[] {
  const counters = new Map<MainCategory, number>()

  return files.map((file) => {
    const entry = draftEntries[file.path] ?? defaultEntryFor(file)
    const count = (counters.get(entry.mainCategory) ?? 0) + 1
    counters.set(entry.mainCategory, count)
    const sequence = String(count).padStart(2, '0')
    const safeContent = sanitizeFilePart(entry.content)
    const prefix = categoryPrefix(entry.mainCategory, entry.content)
    const extension = outputExtension(file, entry)

    return {
      file,
      entry,
      sequence,
      hasContent: Boolean(safeContent),
      outputName: safeContent ? `${prefix}_${safeContent}_${sequence}.${extension}` : '请填写具体内容后生成名称预览'
    }
  })
}

function buildGlobalSelectionCandidates(namedAssets: NamedAsset[]): GlobalSelectionCandidate[] {
  return namedAssets
    .filter((item) => item.file.type === 'image')
    .map((item) => ({
      id: item.file.path,
      file: item.file,
      currentCategory: item.entry.mainCategory,
      currentRecommendedUse: item.entry.recommendedUse,
      currentContent: item.entry.content,
      outputName: item.outputName,
      featured: item.entry.featured,
      needsReview: item.entry.needsReview || item.entry.mainCategory === '待人工确认素材',
      aiReason: item.entry.ai?.reason,
      aiConfidence: item.entry.ai?.confidence
    }))
}

function defaultSelectionForItem(item: NamedAsset): GlobalSelectionItem {
  return {
    fileId: item.file.path,
    group: '已淘汰素材',
    priority: 'P3',
    reason: '未进入本轮全局精选',
    module2Preferred: false,
    keepForReview: item.entry.needsReview
  }
}

function productPackageName(recognition: ProductRecognition): string {
  const brandMap: Record<string, string> = {
    BMW: '宝马',
    Mercedes: '奔驰',
    'Mercedes-Benz': '奔驰',
    Benz: '奔驰',
    Audi: '奥迪'
  }
  const brand = brandMap[recognition.brand] ?? recognition.brand
  const style = recognition.style === 'CS Style' ? 'CS款' : ''
  const material = recognition.material === 'Real Carbon Fiber' ? '碳纤维' : ''
  const productCore = recognition.productName.replace(/CS/gi, '').replace(/^款/, '') || recognition.productName

  return `${brand}_${recognition.series}_${recognition.chassis}_${style}${material}${productCore}`
}

function contentPlaceholder(category: MainCategory): string {
  if (category === '装车效果图') {
    return '例如：黑色车辆斜前方'
  }

  if (category === '产品单体图') {
    return '例如：白底正面 / 透明底正面'
  }

  if (category === '产品细节图') {
    return '例如：机盖背面结构 / 碳纤维纹路'
  }

  if (category === '客户反馈图') {
    return '例如：红色车辆装车效果'
  }

  if (category === '视频素材') {
    return '例如：黑色车辆装车展示'
  }

  if (category === '不建议使用素材') {
    return '例如：模糊 / 重复 / 角度不佳'
  }

  return '请描述素材具体内容'
}

function Step2Page({ aiReady, aiStatus, aiStatusMessage, recognition, scanResult }: Step2PageProps): ReactElement {
  const [draftEntries, setDraftEntries] = useState<Record<string, OrganizeDraftEntry>>({})
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('全部')
  const [useFilter, setUseFilter] = useState<UseFilter>('全部用途')
  const [featuredOnly, setFeaturedOnly] = useState(false)
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [previewFile, setPreviewFile] = useState<AssetFile | null>(null)
  const [globalSelection, setGlobalSelection] = useState<SavedGlobalSelection | null>(null)
  const [globalSelectionRunning, setGlobalSelectionRunning] = useState(false)
  const [showModule2Preview, setShowModule2Preview] = useState(false)
  const [notice, setNotice] = useState('')
  const [aiProgress, setAIProgress] = useState<AIProgress>({
    total: 0,
    current: 0,
    success: 0,
    failed: 0,
    pending: 0,
    running: false,
    stopping: false,
    message: ''
  })
  const stopAIRequestedRef = useRef(false)

  const mediaItems = useMemo(() => (scanResult ? getMediaItems(scanResult) : []), [scanResult])
  const packageName = useMemo(() => productPackageName(recognition), [recognition])

  useEffect(() => {
    if (!scanResult) {
      setDraftEntries({})
      setGlobalSelection(null)
      setShowModule2Preview(false)
      return
    }

    const items = getMediaItems(scanResult)
    setDraftEntries(loadSavedDraft(scanResult.path, items))
    setGlobalSelection(loadSavedSelection(scanResult.path, items))
    setShowModule2Preview(false)
    setNotice('')
  }, [scanResult])

  const namedAssets = useMemo(() => buildNamedAssets(mediaItems, draftEntries), [draftEntries, mediaItems])
  const globalSelectionCandidates = useMemo(() => buildGlobalSelectionCandidates(namedAssets), [namedAssets])
  const selectionByFile = globalSelection?.selections ?? {}
  const selectedModule2Assets = useMemo(() => {
    return namedAssets.filter((item) => {
      const selection = selectionByFile[item.file.path]
      return item.file.type === 'image' && selection?.module2Preferred
    })
  }, [namedAssets, selectionByFile])

  const stats = useMemo(() => {
    return {
      total: scanResult?.totals.files ?? 0,
      images: scanResult?.totals.images ?? 0,
      videos: scanResult?.totals.videos ?? 0,
      completed: namedAssets.filter((item) => item.entry.mainCategory !== '待人工确认素材' && !item.entry.needsReview).length,
      pending: namedAssets.filter((item) => item.entry.mainCategory === '待人工确认素材' || item.entry.needsReview).length,
      rejected: namedAssets.filter((item) => item.entry.mainCategory === '不建议使用素材').length,
      featured: namedAssets.filter((item) => item.entry.featured).length
    }
  }, [namedAssets, scanResult])

  const filteredAssets = useMemo(() => {
    return namedAssets.filter((item) => {
      if (categoryFilter !== '全部' && item.entry.mainCategory !== categoryFilter) {
        return false
      }

      if (useFilter !== '全部用途' && item.entry.recommendedUse !== useFilter) {
        return false
      }

      if (featuredOnly && !item.entry.featured) {
        return false
      }

      if (needsReviewOnly && !item.entry.needsReview && item.entry.mainCategory !== '待人工确认素材') {
        return false
      }

      return true
    })
  }, [categoryFilter, featuredOnly, namedAssets, needsReviewOnly, useFilter])

  const aiTargets = useMemo(() => {
    return namedAssets.filter((item) => item.file.type === 'image' && item.entry.mainCategory === '待人工确认素材')
  }, [namedAssets])
  const aiGateMessage = useMemo(() => {
    if (aiStatus === 'success') {
      return ''
    }

    if (aiStatus === 'failed') {
      return 'API 连接未通过，请先解决连接问题后再开始识别。'
    }

    if (aiStatus === 'testing') {
      return '正在测试当前 AI 配置，请等待测试完成。'
    }

    return '请先配置并测试当前 AI 服务商。'
  }, [aiStatus])

  const categoryCounts = useMemo(() => {
    return Object.fromEntries(
      mainCategories.map((category) => [category, namedAssets.filter((item) => item.entry.mainCategory === category).length])
    ) as Record<MainCategory, number>
  }, [namedAssets])

  const useCounts = useMemo(() => {
    return Object.fromEntries(
      recommendedUses.map((use) => [use, namedAssets.filter((item) => item.entry.recommendedUse === use).length])
    ) as Record<RecommendedUse, number>
  }, [namedAssets])

  function updateEntry(filePath: string, patch: Partial<OrganizeDraftEntry>): void {
    if (!scanResult) {
      return
    }

    setDraftEntries((current) => {
      const currentEntry = current[filePath] ?? defaultEntryFor(mediaItems.find((file) => file.path === filePath) as AssetFile)
      const nextEntry = {
        ...currentEntry,
        ...patch
      }
      const nextEntries = {
        ...current,
        [filePath]: nextEntry
      }

      persistDraft(scanResult.path, nextEntries)
      return nextEntries
    })
  }

  function applySelectionFeaturedState(nextSelection: SavedGlobalSelection): void {
    if (!scanResult) {
      return
    }

    setDraftEntries((current) => {
      const nextEntries = { ...current }

      for (const item of namedAssets) {
        const selection = nextSelection.selections[item.file.path]

        if (!selection || item.file.type !== 'image') {
          continue
        }

        nextEntries[item.file.path] = {
          ...(nextEntries[item.file.path] ?? defaultEntryFor(item.file)),
          featured: selection.module2Preferred
        }
      }

      persistDraft(scanResult.path, nextEntries)
      return nextEntries
    })
  }

  function saveSelection(nextSelection: SavedGlobalSelection, syncFeatured = true): void {
    if (!scanResult) {
      return
    }

    persistSelection(scanResult.path, nextSelection)
    setGlobalSelection(nextSelection)
    if (syncFeatured) {
      applySelectionFeaturedState(nextSelection)
    }
  }

  function updateSelection(fileId: string, patch: Partial<GlobalSelectionItem>): void {
    if (!scanResult || !globalSelection) {
      return
    }

    const current = globalSelection.selections[fileId] ?? defaultSelectionForItem(namedAssets.find((item) => item.file.path === fileId) as NamedAsset)
    const inferredModule2Preferred =
      patch.module2Preferred ?? (patch.group ? patch.group !== '已淘汰素材' && (module2PreferredGroups.has(patch.group) || current.module2Preferred) : current.module2Preferred)
    const nextItem = normalizeSelectionItem({
      ...current,
      ...patch,
      fileId,
      module2Preferred: inferredModule2Preferred
    })
    const nextSelection = {
      ...globalSelection,
      selections: {
        ...globalSelection.selections,
        [fileId]: nextItem
      },
      confirmed: false
    }

    saveSelection(nextSelection)
  }

  function handleCategoryChange(file: AssetFile, category: MainCategory): void {
    const patch: Partial<OrganizeDraftEntry> = {
      mainCategory: category,
      needsReview: category === '待人工确认素材',
      transparentCutout: category === '产品单体图' ? draftEntries[file.path]?.transparentCutout ?? false : false
    }

    if (category === '视频素材') {
      patch.recommendedUse = '视频候选'
    } else if (category === '不建议使用素材') {
      patch.recommendedUse = '暂不使用'
    } else if (draftEntries[file.path]?.recommendedUse === '视频候选' || draftEntries[file.path]?.recommendedUse === '暂不使用') {
      patch.recommendedUse = '详情页候选'
    }

    updateEntry(file.path, patch)
  }

  function applyAIAnalysis(file: AssetFile, analysis: AIImageAnalysis): void {
    if (!scanResult) {
      return
    }

    setDraftEntries((current) => {
      const nextEntries = {
        ...current,
        [file.path]: {
          ...(current[file.path] ?? defaultEntryFor(file)),
          mainCategory: analysis.mainCategory,
          content: analysis.content,
          recommendedUse: analysis.recommendedUse,
          featured: analysis.featured,
          needsReview: analysis.needsReview,
          transparentCutout: false,
          ai: {
            status: 'suggested' as const,
            reason: analysis.reason,
            confidence: analysis.confidence,
            analyzedAt: new Date().toISOString()
          }
        }
      }

      persistDraft(scanResult.path, nextEntries)
      return nextEntries
    })
  }

  function markAIFailed(file: AssetFile): void {
    if (!scanResult) {
      return
    }

    setDraftEntries((current) => {
      const nextEntries = {
        ...current,
        [file.path]: {
          ...(current[file.path] ?? defaultEntryFor(file)),
          mainCategory: '待人工确认素材' as const,
          needsReview: true,
          ai: {
            status: 'failed' as const,
            reason: 'AI识别失败，可重新尝试',
            confidence: '低' as const,
            analyzedAt: new Date().toISOString()
          }
        }
      }

      persistDraft(scanResult.path, nextEntries)
      return nextEntries
    })
  }

  async function runGlobalSelection(): Promise<void> {
    if (!scanResult || globalSelectionRunning) {
      return
    }

    if (!window.zeson) {
      setNotice('请在 Electron 桌面端使用 AI 精选。')
      return
    }

    if (!aiReady) {
      setNotice(aiGateMessage || '请先配置并测试当前 AI 服务商。')
      return
    }

    if (globalSelectionCandidates.length === 0) {
      setNotice('当前没有可用于 AI 精选的图片素材。')
      return
    }

    const pendingCount = namedAssets.filter((item) => item.file.type === 'image' && (item.entry.mainCategory === '待人工确认素材' || item.entry.needsReview)).length
    if (pendingCount > Math.max(3, Math.round(globalSelectionCandidates.length * 0.2))) {
      const confirmed = window.confirm('建议先完成素材分类，再进行全局精选。仍然继续 AI 精选做图素材吗？')
      if (!confirmed) {
        return
      }
    }

    setNotice('AI 正在进行全局精选，会对当前已分类图片做整体对比。')
    setGlobalSelectionRunning(true)

    const result = await window.zeson.selectGlobalImageAssetsWithAI({
      recognition,
      candidates: globalSelectionCandidates
    })

    setGlobalSelectionRunning(false)

    if (!result.ok) {
      setNotice(result.detail ? `${result.message} ${result.detail}` : result.message)
      return
    }

    const aiSelections = Object.fromEntries(result.selections.map((item) => [item.fileId, normalizeSelectionItem(item)]))
    const nextSelection: SavedGlobalSelection = {
      folderPath: scanResult.path,
      updatedAt: new Date().toISOString(),
      aiSelections,
      selections: { ...aiSelections },
      summary: result.summary,
      confirmed: false
    }

    saveSelection(nextSelection)
    setShowModule2Preview(false)
    setNotice('AI精选做图素材已完成，请检查下方“做图精选结果”。')
  }

  function restoreAISelection(): void {
    if (!globalSelection || !scanResult) {
      return
    }

    const nextSelection: SavedGlobalSelection = {
      ...globalSelection,
      selections: { ...globalSelection.aiSelections },
      confirmed: false
    }

    saveSelection(nextSelection)
    setNotice('已恢复到本轮 AI 精选刚完成时的原始建议。')
  }

  function saveGlobalSelection(): void {
    if (!scanResult || !globalSelection) {
      setNotice('当前还没有可保存的做图精选结果。')
      return
    }

    saveSelection(globalSelection)
    setNotice('当前精选结果已保存到应用本地，不会写入原始素材文件夹。')
  }

  function confirmGlobalSelection(): void {
    if (!scanResult || !globalSelection) {
      setNotice('请先完成 AI 精选做图素材。')
      return
    }

    const nextSelection = {
      ...globalSelection,
      confirmed: true
    }
    saveSelection(nextSelection, false)
    window.alert('精选结果已确认。下一模块将优先读取这批素材用于国际站主图生成。')
  }

  async function runAIRecognition(): Promise<void> {
    if (!scanResult || aiProgress.running) {
      return
    }

    if (!window.zeson) {
      setNotice('请在 Electron 桌面端使用 AI 识别。')
      return
    }

    if (!aiReady) {
      setNotice(aiGateMessage || '请先配置并测试当前 AI 服务商。')
      return
    }

    const targets = aiTargets
    if (targets.length === 0) {
      setNotice('当前没有需要 AI 识别的待人工确认图片。')
      return
    }

    setNotice('')
    stopAIRequestedRef.current = false
    setAIProgress({
      total: targets.length,
      current: 0,
      success: 0,
      failed: 0,
      pending: targets.length,
      running: true,
      stopping: false,
      message: `正在识别：0 / ${targets.length}`
    })

    let success = 0
    let failed = 0
    let stillNeedsReview = 0

    for (const [index, item] of targets.entries()) {
      if (stopAIRequestedRef.current) {
        setAIProgress({
          total: targets.length,
          current: index,
          success,
          failed,
          pending: targets.length - index,
          running: false,
          stopping: false,
          message: '用户已停止识别'
        })
        setNotice('用户已停止识别，已返回的识别结果保留，未处理图片仍保持待人工确认。')
        return
      }

      setAIProgress({
        total: targets.length,
        current: index,
        success,
        failed,
        pending: targets.length - index,
        running: true,
        stopping: false,
        message: `正在识别：${index + 1} / ${targets.length}`
      })

      const result = await window.zeson.analyzeImageWithAI({
        file: item.file,
        recognition
      })

      if (result.ok) {
        success += 1
        if (result.analysis.needsReview || result.analysis.mainCategory === '待人工确认素材') {
          stillNeedsReview += 1
        }
        applyAIAnalysis(item.file, result.analysis)
      } else {
        failed += 1
        stillNeedsReview += 1
        markAIFailed(item.file)

        if (result.critical) {
          const abortMessage = `识别已中止：${result.message}`
          setAIProgress({
            total: targets.length,
            current: index + 1,
            success,
            failed,
            pending: targets.length - index - 1,
            running: false,
            stopping: false,
            message: abortMessage,
            abortReason: result.detail
          })
          setNotice(abortMessage)
          return
        }
      }

      setAIProgress({
        total: targets.length,
        current: index + 1,
        success,
        failed,
        pending: targets.length - index - 1,
        running: true,
        stopping: stopAIRequestedRef.current,
        message: `正在识别：${index + 1} / ${targets.length}`
      })
    }

    setAIProgress({
      total: targets.length,
      current: targets.length,
      success,
      failed,
      pending: 0,
      running: false,
      stopping: false,
      message: `AI识别完成：成功分析 ${success} 张，${stillNeedsReview} 张仍需人工确认。`
    })
    setNotice(`AI识别完成：成功分析 ${success} 张，${stillNeedsReview} 张仍需人工确认。`)
  }

  function stopAIRecognition(): void {
    if (!aiProgress.running) {
      return
    }

    stopAIRequestedRef.current = true
    setAIProgress((current) => ({
      ...current,
      stopping: true,
      message: '用户已停止识别，正在停止后续任务'
    }))
  }

  function saveDraft(): void {
    if (!scanResult) {
      return
    }

    persistDraft(scanResult.path, draftEntries)
    setNotice('当前整理草稿已保存到应用本地，不会写入原始素材文件夹。')
  }

  function restoreDefaults(): void {
    if (!scanResult) {
      return
    }

    const confirmed = window.confirm('确定恢复默认分类吗？当前已填写的分类、具体内容和勾选状态会被重置。')
    if (!confirmed) {
      return
    }

    const defaults = createDefaultDraft(mediaItems)
    setDraftEntries(defaults)
    persistDraft(scanResult.path, defaults)
    setNotice('已恢复默认分类。')
  }

  function confirmPlan(): void {
    window.alert('整理方案已确认。下一版本将根据确认方案生成新的标准素材包，原始素材不会被修改。')
  }

  if (!scanResult) {
    return (
      <section className="placeholder-wrap">
        <div className="card placeholder-card">
          <div className="placeholder-icon">
            <FileQuestion size={30} />
          </div>
          <p className="section-kicker">步骤 2</p>
          <h2>素材识别与整理</h2>
          <p>请先在步骤1导入产品素材文件夹。</p>
        </div>
      </section>
    )
  }

  return (
    <div className="organize-page">
      <section className="organize-top">
        <div className="card product-summary-card">
          <div className="summary-title-row">
            <div>
              <p className="section-kicker">步骤 2</p>
              <h2>素材识别与整理</h2>
            </div>
            <div className="package-name-preview">
              <span>素材包名称预览</span>
              <strong>{packageName}</strong>
            </div>
          </div>

          <div className="summary-grid">
            {[
              ['品牌', recognition.brand],
              ['车系', recognition.series],
              ['底盘代码', recognition.chassis],
              ['产品名称', recognition.productName],
              ['产品英文类型', recognition.englishType],
              ['产品形式', recognition.productForm],
              ['默认材质', recognition.material],
              ['款式', recognition.style]
            ].map(([label, value]) => (
              <div className="summary-field" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="organize-actions">
          <button
            className="secondary-action ai-action"
            disabled={aiProgress.running || !aiReady || aiTargets.length === 0}
            onClick={runAIRecognition}
            title={!aiReady ? aiGateMessage : undefined}
            type="button"
          >
            <Sparkles size={16} />
            {aiProgress.running ? 'AI识别中' : `AI识别待确认素材（${aiTargets.length}）`}
          </button>
          {!aiReady ? <div className="ai-gate-hint">{aiGateMessage}<br />当前状态：{aiStatusMessage}</div> : null}
          <button
            className="secondary-action ai-action"
            disabled={globalSelectionRunning || aiProgress.running || !aiReady || globalSelectionCandidates.length === 0}
            onClick={runGlobalSelection}
            title={!aiReady ? aiGateMessage : undefined}
            type="button"
          >
            <Sparkles size={16} />
            {globalSelectionRunning ? 'AI精选中' : 'AI精选做图素材'}
          </button>
          <button className="secondary-action" disabled={!globalSelection} onClick={() => setShowModule2Preview((value) => !value)} type="button">
            <Eye size={16} />
            预览模块2输入素材
          </button>
          <button className="secondary-action" onClick={saveDraft} type="button">
            <Save size={16} />
            保存当前整理草稿
          </button>
          <button className="secondary-action" onClick={restoreDefaults} type="button">
            <RotateCcw size={16} />
            恢复默认分类
          </button>
          <button className="secondary-action strong" onClick={() => setShowPreview((value) => !value)} type="button">
            <Eye size={16} />
            预览整理结果
          </button>
          <button className="primary-action compact" onClick={confirmPlan} type="button">
            <CheckCircle2 size={16} />
            确认整理方案
          </button>
        </div>
      </section>

      {notice ? <div className="notice success">{notice}</div> : null}

      {aiProgress.running || aiProgress.message ? (
        <section className="card ai-progress-card">
          <div className="ai-progress-head">
            <div className="card-heading">
              <Sparkles size={18} />
              <h3>AI识别进度</h3>
            </div>
            <strong>{aiProgress.message}</strong>
          </div>
          <div className="ai-progress-bar">
            <span style={{ width: `${aiProgress.total ? Math.round((aiProgress.current / aiProgress.total) * 100) : 0}%` }} />
          </div>
          <div className="ai-progress-meta">
            <span>已完成：{aiProgress.success}</span>
            <span>失败：{aiProgress.failed}</span>
            <span>待处理：{aiProgress.pending}</span>
          </div>
          {aiProgress.abortReason ? <div className="ai-progress-abort">{aiProgress.abortReason}</div> : null}
          {aiProgress.running ? (
            <button className="secondary-action stop-ai-action" onClick={stopAIRecognition} type="button">
              停止识别
            </button>
          ) : null}
        </section>
      ) : null}

      {globalSelection ? (
        <GlobalSelectionPanel
          namedAssets={namedAssets}
          onConfirm={confirmGlobalSelection}
          onPreview={setPreviewFile}
          onRestore={restoreAISelection}
          onSave={saveGlobalSelection}
          onToggleModule2Preview={() => setShowModule2Preview((value) => !value)}
          onUpdate={updateSelection}
          selection={globalSelection}
          showModule2Preview={showModule2Preview}
        />
      ) : null}

      <section className="organize-stats-grid">
        {[
          ['原始素材总数', stats.total],
          ['图片数量', stats.images],
          ['视频数量', stats.videos],
          ['已完成分类数量', stats.completed],
          ['待人工确认数量', stats.pending],
          ['不建议使用数量', stats.rejected],
          ['已加入做图精选数量', stats.featured]
        ].map(([label, value]) => (
          <div className="stat-card organize-stat" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>

      <section className="card organize-toolbar">
        <div className="toolbar-title">
          <SlidersHorizontal size={18} />
          <h3>筛选工具栏</h3>
        </div>

        <div className="toolbar-row">
          <span className="toolbar-label">主要分类</span>
          <div className="filter-tabs">
            <button className={`filter-tab ${categoryFilter === '全部' ? 'active' : ''}`} onClick={() => setCategoryFilter('全部')} type="button">
              <span>全部</span>
              <strong>{namedAssets.length}</strong>
            </button>
            {mainCategories.map((category) => (
              <button
                className={`filter-tab ${categoryFilter === category ? 'active' : ''}`}
                key={category}
                onClick={() => setCategoryFilter(category)}
                type="button"
              >
                <span>{category}</span>
                <strong>{categoryCounts[category]}</strong>
              </button>
            ))}
          </div>
        </div>

        <div className="toolbar-row">
          <span className="toolbar-label">推荐用途</span>
          <select className="toolbar-select" onChange={(event) => setUseFilter(event.target.value as UseFilter)} value={useFilter}>
            <option value="全部用途">全部用途</option>
            {recommendedUses.map((use) => (
              <option key={use} value={use}>
                {use}（{useCounts[use]}）
              </option>
            ))}
          </select>

          <label className="switch-filter">
            <input checked={featuredOnly} onChange={(event) => setFeaturedOnly(event.target.checked)} type="checkbox" />
            只看做图精选素材
          </label>
          <label className="switch-filter">
            <input checked={needsReviewOnly} onChange={(event) => setNeedsReviewOnly(event.target.checked)} type="checkbox" />
            只看需要人工确认素材
          </label>
        </div>
      </section>

      <section className="card organize-list-card">
        <div className="list-heading">
          <div className="card-heading">
            <ClipboardList size={18} />
            <h3>素材整理审核列表</h3>
          </div>
          <span>{filteredAssets.length} / {namedAssets.length} 个素材</span>
        </div>

        <div className="organize-scroll">
          {filteredAssets.length > 0 ? (
            filteredAssets.map((item) => (
              <OrganizeAssetCard
                item={item}
                key={item.file.path}
                onCategoryChange={(category) => handleCategoryChange(item.file, category)}
                onPreview={setPreviewFile}
                onUpdate={(patch) => updateEntry(item.file.path, patch)}
              />
            ))
          ) : (
            <EmptyState title="当前筛选下没有素材" body="请调整主要分类、推荐用途或勾选筛选条件。" />
          )}
        </div>
      </section>

      {showPreview ? <ResultPreview namedAssets={namedAssets} packageName={packageName} /> : null}
      {previewFile ? <ImagePreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} /> : null}
    </div>
  )
}

function OrganizeAssetCard({
  item,
  onCategoryChange,
  onPreview,
  onUpdate
}: {
  item: NamedAsset
  onCategoryChange: (category: MainCategory) => void
  onPreview: (file: AssetFile) => void
  onUpdate: (patch: Partial<OrganizeDraftEntry>) => void
}): ReactElement {
  const [imageFailed, setImageFailed] = useState(false)
  const { entry, file } = item

  return (
    <article className="organize-item-card">
      <div className="organize-media">
        {file.type === 'image' ? (
          file.previewUrl && !imageFailed ? (
            <button aria-label={`查看大图：${file.name}`} className="image-preview-trigger" onClick={() => onPreview(file)} type="button">
              <img alt={file.name} onError={() => setImageFailed(true)} src={file.previewUrl} />
            </button>
          ) : (
            <div className="organize-fallback">
              <Image size={30} />
              <span>{file.previewStatus === 'failed' ? '预览失败' : file.extension.toUpperCase()}</span>
            </div>
          )
        ) : (
          <div className="organize-video-mark">
            <Video size={34} />
            <span>{file.extension.toUpperCase()} 视频</span>
          </div>
        )}
      </div>

      <div className="organize-form">
        <div className="asset-origin-row">
          <div>
            <strong title={file.name}>{file.name}</strong>
            <div className="origin-meta">
              <span>来源：{file.sourceLabel}</span>
              <span>格式：{file.extension.toUpperCase()}</span>
              <span>大小：{formatSize(file.size)}</span>
            </div>
          </div>
          <span className={`category-pill ${entry.mainCategory === '待人工确认素材' ? 'pending' : ''}`}>{entry.mainCategory}</span>
        </div>

        {entry.ai ? (
          <div className={`ai-suggestion-box ${entry.ai.status === 'failed' ? 'failed' : ''}`}>
            <div>
              <span className="ai-badge">{entry.ai.status === 'failed' ? 'AI识别失败' : 'AI建议'}</span>
              <span className={`confidence-tag confidence-${entry.ai.confidence}`}>可信度：{entry.ai.confidence}</span>
              {entry.needsReview || entry.mainCategory === '待人工确认素材' ? <span className="review-tag">待人工确认</span> : null}
            </div>
            <p>{entry.ai.reason}</p>
          </div>
        ) : null}

        <div className="organize-controls">
          <label>
            <span>主要分类</span>
            <select onChange={(event) => onCategoryChange(event.target.value as MainCategory)} value={entry.mainCategory}>
              {mainCategories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>推荐用途</span>
            <select onChange={(event) => onUpdate({ recommendedUse: event.target.value as RecommendedUse })} value={entry.recommendedUse}>
              {recommendedUses.map((use) => (
                <option key={use} value={use}>
                  {use}
                </option>
              ))}
            </select>
          </label>

          <label className="content-input">
            <span>具体内容</span>
            <input
              onChange={(event) => onUpdate({ content: event.target.value })}
              placeholder={contentPlaceholder(entry.mainCategory)}
              value={entry.content}
            />
          </label>
        </div>

        <div className="organize-checks">
          {file.type === 'image' && entry.mainCategory === '产品单体图' ? (
            <label>
              <input
                checked={entry.transparentCutout}
                onChange={(event) => onUpdate({ transparentCutout: event.target.checked })}
                type="checkbox"
              />
              透明底 / 抠图素材
            </label>
          ) : null}

          <label>
            <input checked={entry.featured} onChange={(event) => onUpdate({ featured: event.target.checked })} type="checkbox" />
            加入做图精选素材
          </label>
          <label>
            <input checked={entry.needsReview} onChange={(event) => onUpdate({ needsReview: event.target.checked })} type="checkbox" />
            需要人工确认
          </label>
        </div>

        <div className={`name-preview ${item.hasContent ? '' : 'empty'}`}>
          <span>整理后中文文件名预览</span>
          <strong>{item.outputName}</strong>
        </div>
      </div>
    </article>
  )
}

function GlobalSelectionPanel({
  namedAssets,
  onConfirm,
  onPreview,
  onRestore,
  onSave,
  onToggleModule2Preview,
  onUpdate,
  selection,
  showModule2Preview
}: {
  namedAssets: NamedAsset[]
  onConfirm: () => void
  onPreview: (file: AssetFile) => void
  onRestore: () => void
  onSave: () => void
  onToggleModule2Preview: () => void
  onUpdate: (fileId: string, patch: Partial<GlobalSelectionItem>) => void
  selection: SavedGlobalSelection
  showModule2Preview: boolean
}): ReactElement {
  const selectedItems = namedAssets.filter((item) => item.file.type === 'image' && selection.selections[item.file.path])
  const groupCounts = Object.fromEntries(
    globalSelectionGroups.map((group) => [group, selectedItems.filter((item) => selection.selections[item.file.path]?.group === group).length])
  ) as Record<GlobalSelectionGroup, number>
  const module2Total = selectedItems.filter((item) => selection.selections[item.file.path]?.module2Preferred).length

  return (
    <section className="card global-selection-card">
      <div className="global-selection-head">
        <div className="card-heading">
          <Sparkles size={18} />
          <h3>做图精选结果</h3>
        </div>
        <div className="global-selection-actions">
          <button className="secondary-action" onClick={onSave} type="button">
            保存当前精选结果
          </button>
          <button className="secondary-action" onClick={onRestore} type="button">
            恢复 AI 精选结果
          </button>
          <button className="secondary-action" onClick={onToggleModule2Preview} type="button">
            预览模块2输入素材
          </button>
          <button className="primary-action compact" onClick={onConfirm} type="button">
            确认精选结果
          </button>
        </div>
      </div>

      <p className="card-note">{selection.summary || 'AI 已完成全局精选。'} 当前仅保存和预览精选结果，不会复制或输出文件。</p>

      <div className="global-selection-summary">
        {globalSelectionGroups.map((group) => (
          <div className="selection-summary-item" key={group}>
            <span>{group}</span>
            <strong>{groupCounts[group] ?? 0}</strong>
          </div>
        ))}
        <div className="selection-summary-item preferred">
          <span>模块2优先读取素材总数</span>
          <strong>{module2Total}</strong>
        </div>
      </div>

      {showModule2Preview ? <Module2InputPreview namedAssets={namedAssets} selection={selection} /> : null}

      <div className="global-selection-groups">
        {globalSelectionGroups.map((group) => {
          const groupItems = selectedItems.filter((item) => selection.selections[item.file.path]?.group === group)

          return (
            <section className="selection-group" key={group}>
              <div className="selection-group-title">
                <h4>{group}</h4>
                <span>{groupItems.length} 张</span>
              </div>
              {groupItems.length > 0 ? (
                <div className="selection-card-grid">
                  {groupItems.map((item) => (
                    <GlobalSelectionAssetCard
                      item={item}
                      key={item.file.path}
                      onPreview={onPreview}
                      onUpdate={onUpdate}
                      selection={selection.selections[item.file.path]}
                    />
                  ))}
                </div>
              ) : (
                <div className="selection-empty">当前无合格素材</div>
              )}
            </section>
          )
        })}
      </div>
    </section>
  )
}

function GlobalSelectionAssetCard({
  item,
  onPreview,
  onUpdate,
  selection
}: {
  item: NamedAsset
  onPreview: (file: AssetFile) => void
  onUpdate: (fileId: string, patch: Partial<GlobalSelectionItem>) => void
  selection: GlobalSelectionItem
}): ReactElement {
  const [imageFailed, setImageFailed] = useState(false)

  return (
    <article className="selection-asset-card">
      <div className="selection-thumb">
        {item.file.previewUrl && !imageFailed ? (
          <button aria-label={`查看大图：${item.file.name}`} className="image-preview-trigger" onClick={() => onPreview(item.file)} type="button">
            <img alt={item.file.name} onError={() => setImageFailed(true)} src={item.file.previewUrl} />
          </button>
        ) : (
          <div className="organize-fallback">
            <Image size={24} />
            <span>{item.file.extension.toUpperCase()}</span>
          </div>
        )}
      </div>

      <div className="selection-asset-body">
        <strong title={item.file.name}>{item.file.name}</strong>
        <div className="selection-meta">
          <span>当前主要分类：{item.entry.mainCategory}</span>
          <span>当前推荐用途：{item.entry.recommendedUse}</span>
          <span>当前具体内容：{item.entry.content || '未填写'}</span>
        </div>

        <div className="selection-controls">
          <label>
            <span>AI 精选分组</span>
            <select onChange={(event) => onUpdate(item.file.path, { group: event.target.value as GlobalSelectionGroup })} value={selection.group}>
              {globalSelectionGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>精选优先级</span>
            <select onChange={(event) => onUpdate(item.file.path, { priority: event.target.value as GlobalSelectionPriority })} value={selection.priority}>
              {globalSelectionPriorities.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="selection-reason">{selection.reason}</p>

        <div className="selection-checks">
          <label>
            <input
              checked={selection.module2Preferred}
              onChange={(event) => onUpdate(item.file.path, { module2Preferred: event.target.checked })}
              type="checkbox"
            />
            推荐给模块2优先读取
          </label>
          <label>
            <input
              checked={selection.keepForReview}
              onChange={(event) => onUpdate(item.file.path, { keepForReview: event.target.checked })}
              type="checkbox"
            />
            保留人工复核
          </label>
        </div>
      </div>
    </article>
  )
}

function Module2InputPreview({ namedAssets, selection }: { namedAssets: NamedAsset[]; selection: SavedGlobalSelection }): ReactElement {
  return (
    <section className="module2-preview">
      <h4>模块2优先读取素材预览</h4>
      {globalSelectionGroups
        .filter((group) => group !== '已淘汰素材')
        .map((group) => {
          const files = namedAssets.filter((item) => {
            const selected = selection.selections[item.file.path]
            return selected?.group === group && selected.module2Preferred
          })

          return (
            <div className="module2-preview-group" key={group}>
              <strong>{group}</strong>
              {files.length > 0 ? (
                <ul>
                  {files.map((item) => (
                    <li key={item.file.path}>{item.hasContent ? item.outputName : item.file.name}</li>
                  ))}
                </ul>
              ) : (
                <span>当前无合格素材</span>
              )}
            </div>
          )
        })}
    </section>
  )
}

function ResultPreview({ namedAssets, packageName }: { namedAssets: NamedAsset[]; packageName: string }): ReactElement {
  const featuredAssets = namedAssets.filter((item) => item.entry.featured)

  return (
    <section className="card result-preview-card">
      <div className="card-heading">
        <PackageCheck size={18} />
        <h3>未来标准素材包结构预览</h3>
      </div>
      <p className="card-note">当前仅展示结构和中文文件名预览，不会真正生成文件夹或复制素材。</p>

      <div className="package-tree">
        <div className="tree-root">{packageName}</div>
        {packageFolders.map((folder) => {
          const files = folder.name === '08_做图精选素材'
            ? featuredAssets
            : folder.category
              ? namedAssets.filter((item) => item.entry.mainCategory === folder.category)
              : []

          return (
            <div className="tree-folder" key={folder.name}>
              <div className="tree-folder-name">{folder.name}</div>
              {files.length > 0 ? (
                <div className="tree-files">
                  {files.map((item) => (
                    <div className={`tree-file ${item.hasContent ? '' : 'muted'}`} key={`${folder.name}-${item.file.path}`}>
                      {item.hasContent ? item.outputName : `${item.file.name}（请填写具体内容）`}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="tree-file muted">暂无素材</div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function EmptyState({ body, title }: { body: string; title: string }): ReactElement {
  return (
    <div className="empty-state">
      <FileQuestion size={32} />
      <h4>{title}</h4>
      <p>{body}</p>
    </div>
  )
}

export default Step2Page
