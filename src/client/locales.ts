/**
 * Locale dictionaries for the audit tab and the approval-card detail.
 * @module @jiyr0119/dsh-write-gate/client/locales
 */

/** Locale ids this plugin ships. */
export const LOCALE_IDS = ['en', 'zh'] as const

/** English copy. */
const EN: Record<string, string> = {
  'tab.title': 'Write gate',
  'tab.empty': 'No gated writes in this session yet.',
  'tab.noSession': 'No session in view.',
  'tab.noRemote': 'The write-gate service is not available in this deployment.',
  'tab.error': 'Could not read the audit trail.',
  'tab.refresh': 'Refresh',
  'tab.tool': 'Tool',
  'tab.path': 'Path',
  'tab.outcome': 'Outcome',
  'outcome.asked': 'asked',
  'outcome.allowed-once': 'allowed',
  'outcome.rejected': 'rejected',
  'outcome.cancelled': 'cancelled',
  'outcome.unavailable': 'unavailable',
  'outcome.remembered': 'remembered',
  'detail.title': 'Change preview',
  'guide.title': 'Write gate',
  'guide.description': 'What the gate asked, and what you decided.',
}

/** Chinese copy. */
const ZH: Record<string, string> = {
  'tab.title': '写入闸门',
  'tab.empty': '本会话还没有被闸门拦下的写入。',
  'tab.noSession': '当前没有会话。',
  'tab.noRemote': '当前部署没有提供 write-gate 服务。',
  'tab.error': '读取审计记录失败。',
  'tab.refresh': '刷新',
  'tab.tool': '工具',
  'tab.path': '路径',
  'tab.outcome': '结果',
  'outcome.asked': '等待决定',
  'outcome.allowed-once': '已放行',
  'outcome.rejected': '已拒绝',
  'outcome.cancelled': '已取消',
  'outcome.unavailable': '通道不可用',
  'outcome.remembered': '会话内已放行',
  'detail.title': '改动预览',
  'guide.title': '写入闸门',
  'guide.description': '闸门问过什么、你决定了什么。',
}

/** Dictionaries keyed by locale id. */
export const DICTS: Record<string, Record<string, string>> = { en: EN, zh: ZH }
