import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, safeStorage, shell } from 'electron'
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { extname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import heicConvert from 'heic-convert'
import OpenAI from 'openai'
import type { Stats } from 'node:fs'
import type {
  AIAnalyzeImagePayload,
  AIAnalyzeImageResult,
  AIConnectionResult,
  AIGlobalSelectionPayload,
  AIGlobalSelectionResult,
  AIProductInfoExtractionPayload,
  AIProductInfoExtractionResult,
  AIPublicationContentPayload,
  AIPublicationContentResult,
  AIProvider,
  AISettingsInput,
  PublicationAttribute,
  PublicationBullet,
  KeywordCoverageItem,
  GlobalSelectionGroup,
  GlobalSelectionItem,
  GlobalSelectionPriority,
  AIImageAnalysis,
  AISettingsState,
  AssetFile,
  AssetFileType,
  AssetFolder,
  FolderScanResult,
  ProductInfoCandidateField,
  ProductInfoConfidence,
  ProductInfoFieldKey
} from '../shared/types'

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic'])
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov'])
const allowedMediaRoots = new Set<string>()
const OPENAI_MODEL = 'gpt-4.1-mini'
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
const DEEPSEEK_MODEL = 'deepseek-v4-flash'
const BAILIAN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const BAILIAN_MODEL = 'qwen-vl-plus'
const GLOBAL_SELECTION_GROUPS: GlobalSelectionGroup[] = [
  '首图核心装车素材',
  '主图装车备选素材',
  '产品单体核心素材',
  '产品细节核心素材',
  '详情补充素材',
  '已淘汰素材'
]
const GLOBAL_SELECTION_PRIORITIES: GlobalSelectionPriority[] = ['P1', 'P2', 'P3']
const AI_IMAGE_CATEGORIES = new Set(['装车效果图', '产品单体图', '产品细节图', '待人工确认素材', '不建议使用素材'])
const AI_RECOMMENDED_USES = new Set(['首图候选', '主图候选', '详情页候选', '暂不使用'])
const AI_CONFIDENCES = new Set(['高', '中', '低'])
const PRODUCT_INFO_FIELDS: Array<{ key: ProductInfoFieldKey; label: string }> = [
  { key: 'productType', label: '产品类型' },
  { key: 'englishProductName', label: '英文产品名称' },
  { key: 'styleName', label: '款式名称' },
  { key: 'material', label: '材质' },
  { key: 'brand', label: '品牌' },
  { key: 'series', label: '车系' },
  { key: 'chassisCode', label: '底盘代码' },
  { key: 'fitmentYears', label: '适配年份' },
  { key: 'facelift', label: 'Pre-LCI / LCI' },
  { key: 'compatibleBumper', label: '适配包围' },
  { key: 'incompatibleRange', label: '不适配范围' }
]
const PRODUCT_INFO_FIELD_KEYS = new Set<ProductInfoFieldKey>(PRODUCT_INFO_FIELDS.map((field) => field.key))
PRODUCT_INFO_FIELDS.unshift({ key: 'productChineseName', label: '产品中文名称' })
PRODUCT_INFO_FIELDS.push({ key: 'installPosition', label: '安装位置' }, { key: 'missingInformation', label: '仍需补充的信息' })
for (const field of PRODUCT_INFO_FIELDS) {
  PRODUCT_INFO_FIELD_KEYS.add(field.key)
}

interface StoredAISettings {
  apiKey: string
  encrypted: boolean
  provider?: AIProvider
  baseURL?: string
  model?: string
}

interface RuntimeAISettings {
  apiKey: string
  provider: AIProvider
  baseURL: string
  model: string
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'zeson-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
])

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1080,
    minHeight: 720,
    title: 'ZESON国际站发品自动化系统',
    backgroundColor: '#f4f1ec',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function normalizeRoot(filePath: string): string {
  return resolve(filePath).toLowerCase()
}

function isPathAllowed(filePath: string): boolean {
  const normalizedPath = normalizeRoot(filePath)
  return Array.from(allowedMediaRoots).some((root) => {
    return normalizedPath === root || normalizedPath.startsWith(`${root}\\`) || normalizedPath.startsWith(`${root}/`)
  })
}

function mediaUrlFor(filePath: string): string {
  return `zeson-media://local/${encodeURIComponent(filePath)}`
}

function getAISettingsPath(): string {
  return join(app.getPath('userData'), 'zeson-ai-settings.json')
}

function maskApiKey(apiKey: string): string {
  return apiKey ? 'API Key：已配置' : ''
}

function normalizeProvider(value: unknown): AIProvider {
  return value === 'deepseek' || value === 'bailian' ? value : 'openai'
}

function defaultBaseURL(provider: AIProvider): string {
  if (provider === 'deepseek') {
    return DEEPSEEK_BASE_URL
  }

  if (provider === 'bailian') {
    return BAILIAN_BASE_URL
  }

  return ''
}

function defaultModel(provider: AIProvider): string {
  if (provider === 'deepseek') {
    return DEEPSEEK_MODEL
  }

  if (provider === 'bailian') {
    return BAILIAN_MODEL
  }

  return OPENAI_MODEL
}

function normalizeBaseURL(provider: AIProvider, value?: string): string {
  const trimmed = value?.trim() ?? ''
  return trimmed || defaultBaseURL(provider)
}

function normalizeModel(provider: AIProvider, value?: string): string {
  const trimmed = value?.trim() ?? ''
  return trimmed || defaultModel(provider)
}

function isBailianVisionModel(model: string): boolean {
  const normalized = model.trim().toLowerCase()

  return /(^|[-_.])vl($|[-_.])/.test(normalized) || normalized.includes('vision') || normalized.startsWith('qvq')
}

function modelForImageAnalysis(settings: RuntimeAISettings): string {
  if (settings.provider === 'bailian' && !isBailianVisionModel(settings.model)) {
    return BAILIAN_MODEL
  }

  return settings.model
}

function imageModelFallbackDetail(settings: RuntimeAISettings): string | undefined {
  if (settings.provider === 'bailian' && !isBailianVisionModel(settings.model)) {
    return `当前百炼模型 ${settings.model} 是文本模型，不适合图片识别；图片识别已自动改用 ${BAILIAN_MODEL}。`
  }

  return undefined
}

function encryptApiKey(apiKey: string, provider: AIProvider, baseURL: string, model: string): StoredAISettings {
  if (safeStorage.isEncryptionAvailable()) {
    return {
      apiKey: safeStorage.encryptString(apiKey).toString('base64'),
      encrypted: true,
      provider,
      baseURL,
      model
    }
  }

  return {
    apiKey: Buffer.from(apiKey, 'utf8').toString('base64'),
    encrypted: false,
    provider,
    baseURL,
    model
  }
}

function decryptApiKey(settings: StoredAISettings): string {
  if (!settings.apiKey) {
    return ''
  }

  if (settings.encrypted && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(settings.apiKey, 'base64'))
  }

  if (settings.encrypted) {
    return ''
  }

  return Buffer.from(settings.apiKey, 'base64').toString('utf8')
}

async function readStoredApiKey(): Promise<string> {
  const settings = await readStoredAISettings()
  return settings.apiKey
}

async function readStoredAISettings(): Promise<RuntimeAISettings> {
  try {
    const raw = await readFile(getAISettingsPath(), 'utf8')
    const settings = JSON.parse(raw) as StoredAISettings
    const provider = normalizeProvider(settings.provider)
    return {
      apiKey: decryptApiKey(settings).trim(),
      provider,
      baseURL: normalizeBaseURL(provider, settings.baseURL),
      model: normalizeModel(provider, settings.model)
    }
  } catch {
    return {
      apiKey: '',
      provider: 'openai',
      baseURL: '',
      model: OPENAI_MODEL
    }
  }
}

async function getAISettingsState(): Promise<AISettingsState> {
  const settings = await readStoredAISettings()

  return {
    hasApiKey: Boolean(settings.apiKey),
    maskedApiKey: maskApiKey(settings.apiKey),
    provider: settings.provider,
    baseURL: settings.baseURL,
    model: settings.model
  }
}

async function saveApiSettings(input: AISettingsInput): Promise<AISettingsState> {
  const currentSettings = await readStoredAISettings()
  const normalizedKey = input.apiKey.trim() || currentSettings.apiKey
  const provider = normalizeProvider(input.provider)
  const baseURL = normalizeBaseURL(provider, input.baseURL)
  const model = normalizeModel(provider, input.model)
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(getAISettingsPath(), JSON.stringify(encryptApiKey(normalizedKey, provider, baseURL, model), null, 2), 'utf8')
  return getAISettingsState()
}

function createOpenAIClient(settings: RuntimeAISettings, timeout = 60_000): OpenAI {
  return new OpenAI({
    apiKey: settings.apiKey,
    baseURL: settings.baseURL || undefined,
    timeout
  })
}

function providerDisplayName(provider: AIProvider): string {
  if (provider === 'bailian') {
    return '阿里云百炼'
  }

  if (provider === 'deepseek') {
    return 'DeepSeek'
  }

  return 'OpenAI'
}

function sanitizeErrorSummary(value: unknown): string {
  const error = value as { message?: string; code?: string; type?: string; status?: number }
  const parts = [error.status ? `HTTP ${error.status}` : '', error.code, error.type, error.message]
    .filter(Boolean)
    .join(' / ')

  return (parts || String(value))
    .replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .slice(0, 280)
}

function classifyOpenAIError(error: unknown): Required<Pick<AIConnectionResult, 'message' | 'detail' | 'critical'>> &
  Pick<AIConnectionResult, 'statusCode' | 'errorCode'> {
  const apiError = error as { status?: number; code?: string; type?: string; message?: string }
  const statusCode = typeof apiError.status === 'number' ? apiError.status : undefined
  const errorCode = typeof apiError.code === 'string' ? apiError.code : typeof apiError.type === 'string' ? apiError.type : undefined
  const rawSummary = sanitizeErrorSummary(error)
  const lowerSummary = rawSummary.toLowerCase()

  if (statusCode === 401 || lowerSummary.includes('invalid api key') || lowerSummary.includes('incorrect api key')) {
    return {
      message: 'API Key 无效或已失效，请重新创建并填写新的 API Key。',
      detail: rawSummary,
      statusCode,
      errorCode,
      critical: true
    }
  }

  if (statusCode === 429 || lowerSummary.includes('insufficient_quota') || lowerSummary.includes('quota') || lowerSummary.includes('billing')) {
    return {
      message: '当前 API 账户可能未开通计费或余额不足，请检查 OpenAI Platform 的 Billing / Credits 设置。',
      detail: rawSummary,
      statusCode,
      errorCode,
      critical: true
    }
  }

  if (
    statusCode === 403 ||
    lowerSummary.includes('model') ||
    lowerSummary.includes('does not exist') ||
    lowerSummary.includes('not have access') ||
    lowerSummary.includes('unsupported')
  ) {
    return {
      message: '当前 API Key 无法使用所选模型，请检查模型权限或更换可用模型。',
      detail: rawSummary,
      statusCode,
      errorCode,
      critical: true
    }
  }

  if (
    lowerSummary.includes('request timed out') ||
    lowerSummary.includes('timed out') ||
    lowerSummary.includes('timeout') ||
    lowerSummary.includes('etimedout') ||
    lowerSummary.includes('connect timeout')
  ) {
    return {
      message: 'API 请求超时：本机能打开 API 域名，但当前模型请求没有及时返回。请更换模型、切换百炼接口，或检查公司网络代理。',
      detail: rawSummary,
      statusCode,
      errorCode,
      critical: true
    }
  }

  if (
    lowerSummary.includes('fetch failed') ||
    lowerSummary.includes('network') ||
    lowerSummary.includes('enotfound') ||
    lowerSummary.includes('econnreset')
  ) {
    return {
      message: '网络请求失败，请检查当前网络后重试。',
      detail: rawSummary,
      statusCode,
      errorCode,
      critical: true
    }
  }

  return {
    message: `连接失败，原始错误摘要：${rawSummary}`,
    detail: rawSummary,
    statusCode,
    errorCode,
    critical: false
  }
}

function classifyFile(extension: string): AssetFileType {
  if (IMAGE_EXTENSIONS.has(extension)) {
    return 'image'
  }

  if (VIDEO_EXTENSIONS.has(extension)) {
    return 'video'
  }

  return 'other'
}

function sourceLabelFor(rootPath: string, currentDirectory: string): { isFromSubfolder: boolean; label: string } {
  const relativeDirectory = relative(rootPath, currentDirectory)

  if (!relativeDirectory) {
    return {
      isFromSubfolder: false,
      label: '根目录'
    }
  }

  return {
    isFromSubfolder: true,
    label: relativeDirectory.split(/[\\/]+/).join(' / ')
  }
}

function getHeicPreviewCacheDir(): string {
  return join(app.getPath('temp'), 'zeson-product-preview-cache')
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function createHeicPreview(filePath: string, fileStat: Stats): Promise<{ previewPath?: string; previewUrl?: string; status: AssetFile['previewStatus'] }> {
  const cacheDir = getHeicPreviewCacheDir()
  const cacheKey = createHash('sha1').update(`${filePath}:${fileStat.size}:${fileStat.mtimeMs}`).digest('hex')
  const previewPath = join(cacheDir, `${cacheKey}.jpg`)

  try {
    await mkdir(cacheDir, { recursive: true })
    allowedMediaRoots.add(normalizeRoot(cacheDir))

    if (!(await fileExists(previewPath))) {
      const sourceBuffer = await readFile(filePath)
      const converted = await heicConvert({
        buffer: sourceBuffer,
        format: 'JPEG',
        quality: 0.82
      })

      await writeFile(previewPath, toBuffer(converted))
    }

    return {
      previewPath,
      previewUrl: mediaUrlFor(previewPath),
      status: 'ready'
    }
  } catch {
    return {
      status: 'failed'
    }
  }
}

function toBuffer(value: Buffer | ArrayBuffer | Uint8Array): Buffer {
  return value instanceof ArrayBuffer ? Buffer.from(value) : Buffer.from(value.buffer, value.byteOffset, value.byteLength)
}

function compressImageForAI(buffer: Buffer): Buffer {
  const image = nativeImage.createFromBuffer(buffer)

  if (image.isEmpty()) {
    return buffer
  }

  const size = image.getSize()
  const width = size.width > 1200 ? 1200 : size.width
  const resized = width > 0 && width < size.width ? image.resize({ width, quality: 'good' }) : image
  return resized.toJPEG(82)
}

async function imageDimensionsFromPath(filePath: string): Promise<AssetFile['dimensions']> {
  try {
    const buffer = await readFile(filePath)
    const image = nativeImage.createFromBuffer(buffer)

    if (image.isEmpty()) {
      return undefined
    }

    const size = image.getSize()
    return size.width > 0 && size.height > 0 ? size : undefined
  } catch {
    return undefined
  }
}

async function imageDataUrlForAI(file: AssetFile): Promise<string> {
  const extension = file.extension.toLowerCase()
  let sourceBuffer: Buffer

  if (extension === 'heic') {
    const fileStat = await stat(file.path)
    const preview = await createHeicPreview(file.path, fileStat)

    if (!preview.previewPath) {
      throw new Error('HEIC 临时预览生成失败')
    }

    sourceBuffer = await readFile(preview.previewPath)
  } else {
    sourceBuffer = await readFile(file.path)
  }

  // AI input is always built from the original image file, or for HEIC the full-frame converted preview.
  // The renderer thumbnail is never captured or sent to OpenAI.
  const jpegBuffer = compressImageForAI(sourceBuffer)
  return `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`
}

function validateAIAnalysis(value: unknown): AIImageAnalysis {
  const data = value as Partial<AIImageAnalysis>

  if (!AI_IMAGE_CATEGORIES.has(String(data.mainCategory))) {
    throw new Error('AI 返回的主要分类不在允许范围内')
  }

  if (!AI_RECOMMENDED_USES.has(String(data.recommendedUse))) {
    throw new Error('AI 返回的推荐用途不在允许范围内')
  }

  const confidence = normalizeAIConfidence(data.confidence) ?? '中'

  return {
    mainCategory: data.mainCategory as AIImageAnalysis['mainCategory'],
    content: typeof data.content === 'string' ? data.content.trim().slice(0, 24) : '',
    recommendedUse: data.recommendedUse as AIImageAnalysis['recommendedUse'],
    featured: Boolean(data.featured),
    needsReview: Boolean(data.needsReview),
    reason: typeof data.reason === 'string' ? data.reason.trim().slice(0, 80) : 'AI 未返回识别理由',
    confidence
  }
}

function normalizeAIConfidence(value: unknown): AIImageAnalysis['confidence'] | null {
  const raw = String(value ?? '').trim()

  if (AI_CONFIDENCES.has(raw)) {
    return raw as AIImageAnalysis['confidence']
  }

  const lower = raw.toLowerCase()

  if (raw.includes('高') || lower.includes('high')) {
    return '高'
  }

  if (raw.includes('中') || lower.includes('medium') || lower.includes('normal')) {
    return '中'
  }

  if (raw.includes('低') || lower.includes('low')) {
    return '低'
  }

  const numericMatch = raw.match(/\d+(?:\.\d+)?/)
  if (!numericMatch) {
    return null
  }

  const parsed = Number(numericMatch[0])
  if (!Number.isFinite(parsed)) {
    return null
  }

  const score = raw.includes('%') || parsed > 1 ? parsed / 100 : parsed

  if (score >= 0.8) {
    return '高'
  }

  if (score >= 0.5) {
    return '中'
  }

  return '低'
}

function normalizeProductInfoConfidence(value: unknown): ProductInfoConfidence {
  return normalizeAIConfidence(value) ?? '中'
}

function validateProductInfoExtraction(value: unknown): AIProductInfoExtractionResult {
  const data = value as {
    fields?: Array<Partial<ProductInfoCandidateField>>
    supplierQuestions?: Array<{ question?: unknown; reason?: unknown; relatedFields?: unknown }>
    summary?: unknown
  }

  const fieldsByKey = new Map<ProductInfoFieldKey, Partial<ProductInfoCandidateField>>()

  if (Array.isArray(data.fields)) {
    for (const field of data.fields) {
      if (PRODUCT_INFO_FIELD_KEYS.has(field.key as ProductInfoFieldKey)) {
        fieldsByKey.set(field.key as ProductInfoFieldKey, field)
      }
    }
  }

  const fields = PRODUCT_INFO_FIELDS.map((definition) => {
    const raw = fieldsByKey.get(definition.key)

    return {
      key: definition.key,
      label: definition.label,
      candidate: typeof raw?.candidate === 'string' ? raw.candidate.trim().slice(0, 160) : '',
      evidence: typeof raw?.evidence === 'string' ? raw.evidence.trim().slice(0, 240) : 'AI 未返回明确判断依据，请人工核验。',
      confidence: normalizeProductInfoConfidence(raw?.confidence),
      status: '待确认' as const
    }
  })

  const supplierQuestions = Array.isArray(data.supplierQuestions)
    ? data.supplierQuestions.slice(0, 16).map((question, index) => {
        const relatedFields = Array.isArray(question.relatedFields)
          ? question.relatedFields.filter((field): field is ProductInfoFieldKey => PRODUCT_INFO_FIELD_KEYS.has(field as ProductInfoFieldKey))
          : []

        return {
          id: `supplier-question-${index + 1}`,
          question: typeof question.question === 'string' ? question.question.trim().slice(0, 180) : '请供应商确认该适配信息是否准确。',
          reason: typeof question.reason === 'string' ? question.reason.trim().slice(0, 180) : 'AI 依据不足，需要人工核验。',
          relatedFields
        }
      })
    : []

  return {
    ok: true,
    fields,
    supplierQuestions,
    summary: typeof data.summary === 'string' ? data.summary.trim().slice(0, 260) : 'AI 已生成候选产品资料，请人工确认后再用于正式资料。'
  }
}

function parseModelJson(text: string): unknown {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  const jsonText = fenced?.[1]?.trim() ?? trimmed
  return JSON.parse(jsonText)
}

function firstChatText(response: unknown): string {
  const content = (response as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content

  if (typeof content === 'string') {
    return content
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => ('text' in part && typeof part.text === 'string' ? part.text : ''))
      .join('')
  }

  return ''
}

async function testAIConnection(): Promise<AIConnectionResult> {
  const settings = await readStoredAISettings()

  if (!settings.apiKey) {
    return {
      ok: false,
      message: 'API Key is not configured'
    }
  }

  try {
    const client = createOpenAIClient(settings, settings.provider === 'openai' ? 90_000 : 45_000)

    if (settings.provider === 'openai') {
      await client.responses.create({
        model: settings.model,
        input: 'Reply with OK only.',
        max_output_tokens: 4
      })
    } else {
      await client.chat.completions.create({
        model: settings.model,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
        max_tokens: 4
      })
    }

    return {
      ok: true,
      message: `连接成功：${providerDisplayName(settings.provider)} / 当前模型可用`,
      detail: [
        `服务商：${providerDisplayName(settings.provider)}`,
        `Base URL：${settings.baseURL || 'OpenAI 默认地址'}`,
        `当前模型：${settings.model}`,
        imageModelFallbackDetail(settings) ?? ''
      ]
        .filter(Boolean)
        .join('；')
    }
  } catch (error) {
    const classified = classifyOpenAIError(error)
    const safeDetail = [
      `服务商：${providerDisplayName(settings.provider)}`,
      `Base URL：${settings.baseURL || 'OpenAI 默认地址'}`,
      `当前模型：${settings.model}`,
      `错误摘要：${classified.detail}`
    ].join('；')

    console.error('AI connection test failed', {
      provider: settings.provider,
      baseURL: settings.baseURL || 'default',
      model: settings.model,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      detail: safeDetail
    })

    return {
      ok: false,
      message: classified.message,
      detail: safeDetail,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      critical: classified.critical
    }
  }
}
async function analyzeImageWithAI(payload: AIAnalyzeImagePayload): Promise<AIAnalyzeImageResult> {
  const settings = await readStoredAISettings()

  if (!settings.apiKey) {
    return {
      ok: false,
      message: '请先在 AI 设置中配置当前服务商的 API Key。'
    }
  }

  if (settings.provider === 'deepseek') {
    return {
      ok: false,
      message: 'DeepSeek 当前仅用于文本接口连接测试，图片识别请切换到 OpenAI 或阿里云百炼视觉模型。',
      critical: true
    }
  }

  if (payload.file.type !== 'image') {
    return {
      ok: false,
      message: '当前版本仅分析图片素材'
    }
  }

  try {
    const imageDataUrl = await imageDataUrlForAI(payload.file)
    const client = createOpenAIClient(settings)

    if (settings.provider === 'bailian') {
      const categoryOptions = Array.from(AI_IMAGE_CATEGORIES).join(' / ')
      const useOptions = Array.from(AI_RECOMMENDED_USES).join(' / ')
      const imageModel = modelForImageAnalysis(settings)
      const fallbackDetail = imageModelFallbackDetail(settings)

      if (fallbackDetail) {
        console.warn('Bailian text model selected; using vision model for image analysis', {
          configuredModel: settings.model,
          imageModel
        })
      }

      const response = await client.chat.completions.create({
        model: imageModel,
        messages: [
          {
            role: 'system',
            content:
              'You are a B2B automotive aftermarket product asset reviewer. Analyze one image and return only valid JSON. Do not suggest file copy, move, delete, conversion, or rename operations.'
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: [
                  'Analyze this product asset image for manual review.',
                  `Product: ${payload.recognition.brand} ${payload.recognition.series} ${payload.recognition.chassis} ${payload.recognition.productName}`,
                  `Form: ${payload.recognition.englishType} / ${payload.recognition.productForm} / ${payload.recognition.material} / ${payload.recognition.style}`,
                  `Original file: ${payload.file.name}`,
                  `Source location: ${payload.file.sourceLabel}`,
                  `Format: ${payload.file.extension.toUpperCase()}`,
                  `mainCategory must be one of: ${categoryOptions}`,
                  `recommendedUse must be one of: ${useOptions}`,
                  'Return JSON with keys: mainCategory, content, recommendedUse, featured, needsReview, reason, confidence.',
                  'content must be a short Chinese phrase suitable for file naming.',
                  'confidence must be one of these Chinese values: 高 / 中 / 低. Do not return numbers or percentages.'
                ].join('\n')
              },
              {
                type: 'image_url',
                image_url: { url: imageDataUrl }
              }
            ] as any
          }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 500
      })

      return {
        ok: true,
        analysis: validateAIAnalysis(parseModelJson(firstChatText(response)))
      }
    }

    const response = await client.responses.create({
      model: settings.model,
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text:
                '你是汽车改装行业B端商品素材整理助手。你只为单张图片给出素材分类建议，不执行、不建议任何文件复制、移动、删除、转换或重命名操作。输出必须严格符合 JSON Schema。'
            }
          ]
        },
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: [
                '请分析这张产品素材图片，并返回适合人工审核的结构化建议。',
                '当前产品信息：',
                `品牌：${payload.recognition.brand}`,
                `车系：${payload.recognition.series}`,
                `底盘代码：${payload.recognition.chassis}`,
                `产品名称：${payload.recognition.productName}`,
                `产品英文类型：${payload.recognition.englishType}`,
                `产品形式：${payload.recognition.productForm}`,
                `默认材质：${payload.recognition.material}`,
                `款式：${payload.recognition.style}`,
                '图片信息：',
                `原文件名：${payload.file.name}`,
                `原始来源位置：${payload.file.sourceLabel}`,
                `原始格式：${payload.file.extension.toUpperCase()}`,
                '分类只能从：装车效果图、产品单体图、产品细节图、待人工确认素材、不建议使用素材 中选择。',
                '根目录图片不要自动归类为客户反馈图。如果无法清楚判断，保持待人工确认素材。',
                '具体内容必须是简短中文短语，适合文件名，不要包含品牌、底盘代码或完整产品名。',
                '推荐用途只能从：首图候选、主图候选、详情页候选、暂不使用 中选择。'
              ].join('\n')
            },
            {
              type: 'input_image',
              image_url: imageDataUrl,
              detail: 'low'
            }
          ]
        }
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'zeson_asset_suggestion',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['mainCategory', 'content', 'recommendedUse', 'featured', 'needsReview', 'reason', 'confidence'],
            properties: {
              mainCategory: {
                type: 'string',
                enum: ['装车效果图', '产品单体图', '产品细节图', '待人工确认素材', '不建议使用素材']
              },
              content: {
                type: 'string'
              },
              recommendedUse: {
                type: 'string',
                enum: ['首图候选', '主图候选', '详情页候选', '暂不使用']
              },
              featured: {
                type: 'boolean'
              },
              needsReview: {
                type: 'boolean'
              },
              reason: {
                type: 'string'
              },
              confidence: {
                type: 'string',
                enum: ['高', '中', '低']
              }
            }
          }
        }
      },
      max_output_tokens: 420
    })

    const parsed = JSON.parse(response.output_text)
    return {
      ok: true,
      analysis: validateAIAnalysis(parsed)
    }
  } catch (error) {
    const classified = classifyOpenAIError(error)
    console.error('OpenAI image analysis failed', {
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      detail: classified.detail
    })

    return {
      ok: false,
      message: classified.critical ? classified.message : 'AI识别失败，可重新尝试',
      detail: classified.detail,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      critical: classified.critical
    }
  }
}

function validateGlobalSelection(value: unknown, payload: AIGlobalSelectionPayload): AIGlobalSelectionResult {
  const data = value as { selections?: Partial<GlobalSelectionItem>[]; summary?: string }
  const candidateIds = new Set(payload.candidates.map((candidate) => candidate.id))
  const usedIds = new Set<string>()
  const selections: GlobalSelectionItem[] = []

  if (!Array.isArray(data.selections)) {
    throw new Error('AI 未返回有效的全局精选结果')
  }

  for (const item of data.selections) {
    const fileId = typeof item.fileId === 'string' ? item.fileId : ''

    if (!candidateIds.has(fileId) || usedIds.has(fileId)) {
      continue
    }

    const group = GLOBAL_SELECTION_GROUPS.includes(item.group as GlobalSelectionGroup)
      ? (item.group as GlobalSelectionGroup)
      : '已淘汰素材'
    const priority = GLOBAL_SELECTION_PRIORITIES.includes(item.priority as GlobalSelectionPriority)
      ? (item.priority as GlobalSelectionPriority)
      : 'P3'

    selections.push({
      fileId,
      group,
      priority,
      reason: typeof item.reason === 'string' ? item.reason.trim().slice(0, 120) : 'AI 未返回入选理由',
      module2Preferred: group === '已淘汰素材' ? false : Boolean(item.module2Preferred),
      keepForReview: Boolean(item.keepForReview)
    })
    usedIds.add(fileId)
  }

  for (const candidate of payload.candidates) {
    if (usedIds.has(candidate.id)) {
      continue
    }

    selections.push({
      fileId: candidate.id,
      group: '已淘汰素材',
      priority: 'P3',
      reason: 'AI 未明确纳入精选分组，默认不进入模块2优先读取',
      module2Preferred: false,
      keepForReview: true
    })
  }

  return {
    ok: true,
    selections,
    summary: typeof data.summary === 'string' ? data.summary.trim().slice(0, 200) : '已完成全局精选'
  }
}

async function selectGlobalImageAssetsWithAI(payload: AIGlobalSelectionPayload): Promise<AIGlobalSelectionResult> {
  const settings = await readStoredAISettings()

  if (!settings.apiKey) {
    return {
      ok: false,
      message: '请先在 AI 设置中配置当前服务商的 API Key。'
    }
  }

  if (settings.provider === 'deepseek') {
    return {
      ok: false,
      message: 'DeepSeek 当前仅用于文本接口连接测试，全局图片精选请切换到 OpenAI 或阿里云百炼视觉模型。',
      critical: true
    }
  }

  const candidates = payload.candidates.filter((candidate) => candidate.file.type === 'image').slice(0, 80)

  if (candidates.length === 0) {
    return {
      ok: false,
      message: '当前没有可用于全局精选的图片素材。'
    }
  }

  try {
    const client = createOpenAIClient(settings, 180_000)
    const content: Array<{ type: 'input_text'; text: string } | { type: 'input_image'; image_url: string; detail: 'low' }> = [
      {
        type: 'input_text',
        text: [
          '请对当前产品已分类素材做一次全局对比精选，不要做文件操作。',
          '目标是筛出后续模块2生成国际站首图/主图组时优先读取的少量高质量参考素材。',
          '产品信息：',
          `品牌：${payload.recognition.brand}`,
          `车系：${payload.recognition.series}`,
          `底盘代码：${payload.recognition.chassis}`,
          `产品名称：${payload.recognition.productName}`,
          `产品英文类型：${payload.recognition.englishType}`,
          `产品形式：${payload.recognition.productForm}`,
          `默认材质：${payload.recognition.material}`,
          `款式：${payload.recognition.style}`,
          '',
          '精选数量建议：首图核心装车素材1-3张；主图装车备选素材2-5张；产品单体核心素材1-3张；产品细节核心素材2-4张；详情补充素材2-6张；其余进入已淘汰素材。',
          '判断标准：产品清晰度、构图价值、主体突出度、角度价值、画面质量、去重与相似图控制、用途匹配。',
          '每个候选只允许出现在一个分组。高度相似连拍不要全部保留，优先保留最清晰、角度最好的一张或少量几张。',
          '已淘汰素材 module2Preferred 必须为 false。'
        ].join('\n')
      }
    ]

    for (const candidate of candidates) {
      content.push({
        type: 'input_text',
        text: [
          `候选ID：${candidate.id}`,
          `原文件名：${candidate.file.name}`,
          `来源位置：${candidate.file.sourceLabel}`,
          `当前主要分类：${candidate.currentCategory}`,
          `当前推荐用途：${candidate.currentRecommendedUse}`,
          `当前具体内容：${candidate.currentContent || '未填写'}`,
          `当前中文文件名预览：${candidate.outputName}`,
          `已勾选做图精选：${candidate.featured ? '是' : '否'}`,
          `需要人工确认：${candidate.needsReview ? '是' : '否'}`,
          `单图AI理由：${candidate.aiReason || '无'}`
        ].join('\n')
      })
      content.push({
        type: 'input_image',
        image_url: await imageDataUrlForAI(candidate.file),
        detail: 'low'
      })
    }

    if (settings.provider === 'bailian') {
      const imageModel = modelForImageAnalysis(settings)
      const fallbackDetail = imageModelFallbackDetail(settings)

      if (fallbackDetail) {
        console.warn('Bailian text model selected; using vision model for global image selection', {
          configuredModel: settings.model,
          imageModel
        })
      }

      const response = await client.chat.completions.create({
        model: imageModel,
        messages: [
          {
            role: 'system',
            content:
              'You are a B2B automotive aftermarket global image selection director. Compare all images globally and return only valid JSON. Do not generate images or suggest file operations.'
          },
          {
            role: 'user',
            content: content.map((part) =>
              part.type === 'input_text'
                ? { type: 'text', text: part.text }
                : { type: 'image_url', image_url: { url: part.image_url } }
            ) as any
          }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 6500
      })

      return validateGlobalSelection(parseModelJson(firstChatText(response)), { ...payload, candidates })
    }

    const response = await client.responses.create({
      model: settings.model,
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text:
                '你是汽车改装行业B端国际站做图素材总监。你只做全局素材对比精选，不生成图片，不建议复制、移动、删除、转换、重命名文件。输出必须严格符合 JSON Schema。'
            }
          ]
        },
        {
          role: 'user',
          content
        }
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'zeson_global_image_selection',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['summary', 'selections'],
            properties: {
              summary: {
                type: 'string'
              },
              selections: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['fileId', 'group', 'priority', 'reason', 'module2Preferred', 'keepForReview'],
                  properties: {
                    fileId: {
                      type: 'string'
                    },
                    group: {
                      type: 'string',
                      enum: GLOBAL_SELECTION_GROUPS
                    },
                    priority: {
                      type: 'string',
                      enum: GLOBAL_SELECTION_PRIORITIES
                    },
                    reason: {
                      type: 'string'
                    },
                    module2Preferred: {
                      type: 'boolean'
                    },
                    keepForReview: {
                      type: 'boolean'
                    }
                  }
                }
              }
            }
          }
        }
      },
      max_output_tokens: 6500
    })

    return validateGlobalSelection(JSON.parse(response.output_text), { ...payload, candidates })
  } catch (error) {
    const classified = classifyOpenAIError(error)
    console.error('OpenAI global image selection failed', {
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      detail: classified.detail
    })

    return {
      ok: false,
      message: classified.critical ? classified.message : 'AI精选做图素材失败，可重新尝试。',
      detail: classified.detail,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      critical: classified.critical
    }
  }
}

async function extractProductInfoWithAI(payload: AIProductInfoExtractionPayload): Promise<AIProductInfoExtractionResult> {
  const settings = await readStoredAISettings()

  if (!settings.apiKey) {
    return {
      ok: false,
      message: '请先在 AI 设置中配置 API Key。'
    }
  }

  if (settings.provider === 'deepseek') {
    return {
      ok: false,
      message: 'DeepSeek 当前仅用于文本接口连接测试，产品图片与适配核验请切换到 OpenAI 或阿里云百炼视觉模型。',
      critical: true
    }
  }

  const imageFiles = payload.files.filter((file) => file.type === 'image').slice(0, 10)
  const competitors = payload.competitors.filter((competitor) => {
    return competitor.title.trim() || competitor.sellingPoints.trim() || competitor.description.trim() || competitor.notes?.trim()
  })

  if (imageFiles.length === 0) {
    return {
      ok: false,
      message: '当前没有可用于产品信息提取的图片素材。'
    }
  }

  if (competitors.length === 0) {
    return {
      ok: false,
      message: '请至少录入一个竞品标题、卖点或详情描述。'
    }
  }

  const fieldList = PRODUCT_INFO_FIELDS.map((field) => `${field.key}: ${field.label}`).join('\n')
  const competitorText = competitors
    .map((competitor, index) =>
      [
        `竞品 ${index + 1}`,
        `标题：${competitor.title || '未填写'}`,
        `链接：${competitor.link || '未填写'}`,
        `卖点：${competitor.sellingPoints || '未填写'}`,
        `详情描述：${competitor.description || '未填写'}`,
        `备注：${competitor.notes || '未填写'}`,
        `截图数量：${competitor.screenshots.length}`
      ].join('\n')
    )
    .join('\n\n')
  const textPrompt = [
    '请基于竞品资料、当前产品基础识别信息和产品图片，整理候选产品信息与适配核验卡。',
    'AI 判断不能直接等同于真实适配结论，所有结果都必须作为待确认候选资料返回。',
    '不要生成发布文案，不要建议复制、移动、删除、转换或重命名任何原始素材文件。',
    '',
    '当前产品基础识别：',
    `品牌：${payload.recognition.brand}`,
    `车系：${payload.recognition.series}`,
    `底盘代码：${payload.recognition.chassis}`,
    `产品名称：${payload.recognition.productName}`,
    `产品英文类型：${payload.recognition.englishType}`,
    `产品形式：${payload.recognition.productForm}`,
    `材质：${payload.recognition.material}`,
    `款式：${payload.recognition.style}`,
    '',
    '竞品资料：',
    competitorText,
    '',
    '必须返回以下字段，每个字段都要给 candidate、evidence、confidence：',
    fieldList,
    '',
    '重点核验适配车型、年份、底盘代码、Pre-LCI / LCI、适配包围、不适配范围。',
    '如果竞品资料与图片证据不足，请不要编造确定结论；candidate 可以写“待供应商确认”，并在 supplierQuestions 中提出问题。',
    'confidence 只能返回：高 / 中 / 低。',
    'supplierQuestions 用于生成需要向供应商确认的问题清单，优先围绕年份、LCI、包围兼容、不适配范围和材质真伪。'
  ].join('\n')

  try {
    const client = createOpenAIClient(settings, 180_000)
    const imageParts = await Promise.all(
      imageFiles.map(async (file) => ({
        file,
        dataUrl: await imageDataUrlForAI(file)
      }))
    )
    const competitorScreenshotParts = competitors.flatMap((competitor, competitorIndex) => {
      return competitor.screenshots.slice(0, 4).map((screenshot, screenshotIndex) => ({
        label: `竞品 ${competitorIndex + 1} 截图 ${screenshotIndex + 1}：${screenshot.name}`,
        dataUrl: screenshot.dataUrl
      }))
    }).slice(0, 12)

    if (settings.provider === 'bailian') {
      const imageModel = modelForImageAnalysis(settings)
      const fallbackDetail = imageModelFallbackDetail(settings)

      if (fallbackDetail) {
        console.warn('Bailian text model selected; using vision model for product info extraction', {
          configuredModel: settings.model,
          imageModel
        })
      }

      const response = await client.chat.completions.create({
        model: imageModel,
        messages: [
          {
            role: 'system',
            content:
              'You are a cautious B2B automotive aftermarket fitment analyst. Return only valid JSON. Treat every result as a candidate requiring human confirmation.'
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: textPrompt },
              ...imageParts.flatMap((part) => [
                { type: 'text' as const, text: `图片文件：${part.file.name}；来源：${part.file.sourceLabel}` },
                { type: 'image_url' as const, image_url: { url: part.dataUrl } }
              ]),
              ...competitorScreenshotParts.flatMap((part) => [
                { type: 'text' as const, text: part.label },
                { type: 'image_url' as const, image_url: { url: part.dataUrl } }
              ])
            ] as any
          }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 2800
      })

      return validateProductInfoExtraction(parseModelJson(firstChatText(response)))
    }

    const fieldKeys = PRODUCT_INFO_FIELDS.map((field) => field.key)
    const response = await client.responses.create({
      model: settings.model,
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text:
                '你是谨慎的汽车改装 B2B 产品适配资料分析员。你只输出 JSON Schema 允许的结构化候选资料。所有适配结论都必须等待人工确认。'
            }
          ]
        },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: textPrompt },
            ...imageParts.flatMap((part) => [
              { type: 'input_text' as const, text: `图片文件：${part.file.name}；来源：${part.file.sourceLabel}` },
              { type: 'input_image' as const, image_url: part.dataUrl, detail: 'low' as const }
            ]),
            ...competitorScreenshotParts.flatMap((part) => [
              { type: 'input_text' as const, text: part.label },
              { type: 'input_image' as const, image_url: part.dataUrl, detail: 'low' as const }
            ])
          ]
        }
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'zeson_product_info_verification',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['summary', 'fields', 'supplierQuestions'],
            properties: {
              summary: {
                type: 'string'
              },
              fields: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['key', 'candidate', 'evidence', 'confidence'],
                  properties: {
                    key: {
                      type: 'string',
                      enum: fieldKeys
                    },
                    candidate: {
                      type: 'string'
                    },
                    evidence: {
                      type: 'string'
                    },
                    confidence: {
                      type: 'string',
                      enum: ['高', '中', '低']
                    }
                  }
                }
              },
              supplierQuestions: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['question', 'reason', 'relatedFields'],
                  properties: {
                    question: {
                      type: 'string'
                    },
                    reason: {
                      type: 'string'
                    },
                    relatedFields: {
                      type: 'array',
                      items: {
                        type: 'string',
                        enum: fieldKeys
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      max_output_tokens: 3000
    })

    return validateProductInfoExtraction(JSON.parse(response.output_text))
  } catch (error) {
    const classified = classifyOpenAIError(error)
    console.error('OpenAI product info extraction failed', {
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      detail: classified.detail
    })

    return {
      ok: false,
      message: classified.critical ? classified.message : '产品信息 AI 提取失败，可重新尝试。',
      detail: classified.detail,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      critical: classified.critical
    }
  }
}

function validatePublicationContent(value: unknown): AIPublicationContentResult {
  const data = value as {
    titleEn?: unknown
    titleZh?: unknown
    attributes?: Array<Partial<PublicationAttribute>>
    bullets?: Array<Partial<PublicationBullet>>
    keywordCoverage?: Array<Partial<KeywordCoverageItem>>
    missingFields?: unknown
    summary?: unknown
  }

  const attributes = Array.isArray(data.attributes)
    ? data.attributes.slice(0, 10).map((item, index) => ({
        id: typeof item.id === 'string' ? item.id : `attribute-${index + 1}`,
        nameEn: typeof item.nameEn === 'string' ? item.nameEn.trim().slice(0, 80) : '',
        valueEn: typeof item.valueEn === 'string' ? item.valueEn.trim().slice(0, 120) : '',
        nameZh: typeof item.nameZh === 'string' ? item.nameZh.trim().slice(0, 80) : '',
        valueZh: typeof item.valueZh === 'string' ? item.valueZh.trim().slice(0, 120) : ''
      }))
    : []

  while (attributes.length < 10) {
    const index = attributes.length + 1
    attributes.push({
      id: `attribute-${index}`,
      nameEn: '',
      valueEn: '',
      nameZh: '',
      valueZh: ''
    })
  }

  const bullets = Array.isArray(data.bullets)
    ? data.bullets.slice(0, 5).map((item, index) => ({
        id: typeof item.id === 'string' ? item.id : `bullet-${index + 1}`,
        textEn: typeof item.textEn === 'string' ? item.textEn.trim().slice(0, 260) : '',
        textZh: typeof item.textZh === 'string' ? item.textZh.trim().slice(0, 260) : ''
      }))
    : []

  while (bullets.length < 5) {
    const index = bullets.length + 1
    bullets.push({
      id: `bullet-${index}`,
      textEn: '',
      textZh: ''
    })
  }

  const keywordCoverage = Array.isArray(data.keywordCoverage)
    ? data.keywordCoverage.slice(0, 30).map((item) => ({
        keyword: typeof item.keyword === 'string' ? item.keyword.trim().slice(0, 80) : '',
        usedIn: typeof item.usedIn === 'string' ? item.usedIn.trim().slice(0, 120) : '',
        covered: Boolean(item.covered)
      }))
    : []

  const missingFields = Array.isArray(data.missingFields)
    ? data.missingFields.filter((item): item is string => typeof item === 'string').map((item) => item.trim().slice(0, 120))
    : []

  return {
    ok: true,
    content: {
      titleEn: typeof data.titleEn === 'string' ? data.titleEn.trim().slice(0, 180) : '',
      titleZh: typeof data.titleZh === 'string' ? data.titleZh.trim().slice(0, 180) : '',
      attributes,
      bullets,
      keywordCoverage,
      missingFields
    },
    summary: typeof data.summary === 'string' ? data.summary.trim().slice(0, 240) : '发布内容已生成，请人工审核。'
  }
}

async function generatePublicationContentWithAI(payload: AIPublicationContentPayload): Promise<AIPublicationContentResult> {
  const settings = await readStoredAISettings()

  if (!settings.apiKey) {
    return {
      ok: false,
      message: '请先在 AI 设置中配置 API Key。'
    }
  }

  const confirmedValues = payload.confirmedProductInfo.values
  const confirmedEntries = Object.entries(confirmedValues).filter(([, value]) => typeof value === 'string' && value.trim())

  if (confirmedEntries.length === 0) {
    return {
      ok: false,
      message: '请先确认产品信息，再生成发布内容。'
    }
  }

  const confirmedText = confirmedEntries
    .map(([key, value]) => {
      const label = PRODUCT_INFO_FIELDS.find((field) => field.key === key)?.label ?? key
      const evidence = payload.confirmedProductInfo.evidence[key as ProductInfoFieldKey] || ''
      return `${label}(${key})：${value}${evidence ? `；确认依据：${evidence}` : ''}`
    })
    .join('\n')

  const prompt = [
    '请只根据人工已确认的产品信息，按照阿里国际站发品内容规则生成发布内容。',
    '不要使用未确认字段，不要补写未经确认的车型、年份、LCI、包围兼容或不适配结论。',
    '输出必须是 JSON，不要输出 Markdown。',
    '',
    '当前产品基础识别：',
    `品牌：${payload.recognition.brand}`,
    `车系：${payload.recognition.series}`,
    `底盘代码：${payload.recognition.chassis}`,
    `产品名称：${payload.recognition.productName}`,
    '',
    '人工已确认产品信息：',
    confirmedText,
    '',
    '生成要求：',
    '1. titleEn 为国际站英文标题，控制在 128 characters 内，只写已确认适配、材质、款式和产品类型。',
    '2. titleZh 为标题中文核对翻译。',
    '3. attributes 必须输出 10 条自定义属性，每条包含 nameEn/valueEn/nameZh/valueZh；不要把后台固定属性当成通用模板编造。',
    '4. bullets 是 Alibaba 后台 PRODUCT HIGHLIGHTS，最多 5 条，每条英文 textEn 必须使用 "Title: Content" 格式，并提供 textZh 中文核对；不要输出 8-10 条扩展卖点作为正式后台卖点。',
    '5. keywordCoverage 输出关键词覆盖清单，说明关键词出现在哪里，并区分已覆盖与未覆盖。',
    '6. missingFields 列出仍缺少、不能编造的发布字段；没有阿里后台类目固定字段截图时，必须提示“固定属性需提供后台类目字段截图后映射”。',
    '7. 禁止写入未确认的 OE/OEM/Genuine/Original BMW、Perfect Fit、UV、Autoclave、Bolt-On、No Drilling、Warranty、Delivery Time、MOQ、DDP、Private Label、物流或质保承诺。'
  ].join('\n')

  try {
    const client = createOpenAIClient(settings, 180_000)

    if (settings.provider === 'deepseek' || settings.provider === 'bailian') {
      const response = await client.chat.completions.create({
        model: settings.model,
        messages: [
          {
            role: 'system',
            content:
              'You are an Alibaba.com B2B automotive product listing editor. Return only valid JSON. Use only confirmed product info.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 4200
      })

      return validatePublicationContent(parseModelJson(firstChatText(response)))
    }

    const response = await client.responses.create({
      model: settings.model,
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text:
                '你是阿里国际站 B2B 汽车改装件发品编辑。你只根据人工已确认信息生成发布内容，输出必须符合 JSON Schema。'
            }
          ]
        },
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: prompt
            }
          ]
        }
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'zeson_publication_content',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['summary', 'titleEn', 'titleZh', 'attributes', 'bullets', 'keywordCoverage', 'missingFields'],
            properties: {
              summary: { type: 'string' },
              titleEn: { type: 'string' },
              titleZh: { type: 'string' },
              attributes: {
                type: 'array',
                minItems: 10,
                maxItems: 10,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['id', 'nameEn', 'valueEn', 'nameZh', 'valueZh'],
                  properties: {
                    id: { type: 'string' },
                    nameEn: { type: 'string' },
                    valueEn: { type: 'string' },
                    nameZh: { type: 'string' },
                    valueZh: { type: 'string' }
                  }
                }
              },
              bullets: {
                type: 'array',
                minItems: 1,
                maxItems: 5,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['id', 'textEn', 'textZh'],
                  properties: {
                    id: { type: 'string' },
                    textEn: { type: 'string' },
                    textZh: { type: 'string' }
                  }
                }
              },
              keywordCoverage: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['keyword', 'usedIn', 'covered'],
                  properties: {
                    keyword: { type: 'string' },
                    usedIn: { type: 'string' },
                    covered: { type: 'boolean' }
                  }
                }
              },
              missingFields: {
                type: 'array',
                items: { type: 'string' }
              }
            }
          }
        }
      },
      max_output_tokens: 4200
    })

    return validatePublicationContent(JSON.parse(response.output_text))
  } catch (error) {
    const classified = classifyOpenAIError(error)
    console.error('OpenAI publication content generation failed', {
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      detail: classified.detail
    })

    return {
      ok: false,
      message: classified.critical ? classified.message : '发布内容 AI 生成失败，可重新尝试。',
      detail: classified.detail,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      critical: classified.critical
    }
  }
}

async function collectFolderEntries(rootPath: string, currentPath: string, files: AssetFile[], folders: AssetFolder[]): Promise<void> {
  const entries = await readdir(currentPath, { withFileTypes: true })
  const sortedEntries = entries.sort((first, second) => first.name.localeCompare(second.name, 'zh-CN'))

  for (const entry of sortedEntries) {
    const fullPath = join(currentPath, entry.name)

    if (entry.isDirectory()) {
      const folderRelativePath = relative(rootPath, fullPath)

      folders.push({
        name: entry.name,
        path: fullPath,
        relativePath: folderRelativePath.split(/[\\/]+/).join(' / ')
      })

      await collectFolderEntries(rootPath, fullPath, files, folders)
      continue
    }

    if (!entry.isFile()) {
      continue
    }

    const extension = extname(entry.name).replace('.', '').toLowerCase()
    const type = classifyFile(extension)
    const fileStat = await stat(fullPath)
    const source = sourceLabelFor(rootPath, currentPath)
    const relativePath = relative(rootPath, fullPath).split(/[\\/]+/).join(' / ')
    let previewUrl: string | undefined
    let previewStatus: AssetFile['previewStatus'] = type === 'image' ? 'ready' : undefined
    let dimensions: AssetFile['dimensions']

    if (type === 'image') {
      if (extension === 'heic') {
        const preview = await createHeicPreview(fullPath, fileStat)
        previewUrl = preview.previewUrl
        previewStatus = preview.status
        if (preview.previewPath) {
          dimensions = await imageDimensionsFromPath(preview.previewPath)
        }
      } else {
        previewUrl = mediaUrlFor(fullPath)
        dimensions = await imageDimensionsFromPath(fullPath)
      }
    }

    files.push({
      name: entry.name,
      path: fullPath,
      relativePath,
      sourceLabel: source.label,
      isFromSubfolder: source.isFromSubfolder,
      extension: extension || '无扩展名',
      type,
      size: fileStat.size,
      dimensions,
      previewUrl,
      previewStatus
    })
  }
}

async function scanProductFolder(folderPath: string): Promise<FolderScanResult> {
  const files: AssetFile[] = []
  const folders: AssetFolder[] = []

  allowedMediaRoots.clear()
  allowedMediaRoots.add(normalizeRoot(folderPath))

  await collectFolderEntries(folderPath, folderPath, files, folders)

  const images = files.filter((file) => file.type === 'image')
  const videos = files.filter((file) => file.type === 'video')

  return {
    path: folderPath,
    files,
    images,
    videos,
    folders,
    totals: {
      files: files.length,
      images: images.length,
      videos: videos.length,
      others: files.filter((file) => file.type === 'other').length,
      folders: folders.length
    }
  }
}

app.whenReady().then(() => {
  protocol.handle('zeson-media', async (request) => {
    const requestUrl = new URL(request.url)
    const filePath = decodeURIComponent(requestUrl.pathname.replace(/^\/+/, ''))

    if (!isPathAllowed(filePath)) {
      return new Response('Forbidden', { status: 403 })
    }

    return net.fetch(pathToFileURL(filePath).toString())
  })

  ipcMain.handle('folder:select', async () => {
    const selected = await dialog.showOpenDialog({
      title: '选择产品素材文件夹',
      properties: ['openDirectory']
    })

    if (selected.canceled || selected.filePaths.length === 0) {
      return null
    }

    return scanProductFolder(selected.filePaths[0])
  })

  ipcMain.handle('ai:get-settings', async () => {
    return getAISettingsState()
  })

  ipcMain.handle('ai:save-settings', async (_event, settings: AISettingsInput) => {
    return saveApiSettings(settings)
  })

  ipcMain.handle('ai:test-connection', async () => {
    return testAIConnection()
  })

  ipcMain.handle('ai:analyze-image', async (_event, payload: AIAnalyzeImagePayload) => {
    return analyzeImageWithAI(payload)
  })

  ipcMain.handle('ai:select-global-image-assets', async (_event, payload: AIGlobalSelectionPayload) => {
    return selectGlobalImageAssetsWithAI(payload)
  })

  ipcMain.handle('ai:extract-product-info', async (_event, payload: AIProductInfoExtractionPayload) => {
    return extractProductInfoWithAI(payload)
  })

  ipcMain.handle('ai:generate-publication-content', async (_event, payload: AIPublicationContentPayload) => {
    return generatePublicationContentWithAI(payload)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
