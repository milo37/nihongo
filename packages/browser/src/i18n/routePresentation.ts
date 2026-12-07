export const routeLabelKeys = [
  'routes.home',
  'routes.login',
  'routes.signupConsent',
  'routes.onboarding',
  'routes.dashboard',
  'routes.practiceSetup',
  'routes.practiceSession',
  'routes.result',
  'routes.wrongNoteCenter',
  'routes.wrongNoteHistory',
  'routes.wrongNoteDetail',
  'routes.bookmarks',
  'routes.legal',
  'routes.account',
  'routes.accountData',
  'routes.support',
  'routes.subjects',
  'routes.adminQuestionNew',
  'routes.adminQuestionImport',
  'routes.adminQuestionDetail',
  'routes.adminQuestions',
  'routes.adminAudit',
  'routes.adminReportDetail',
  'routes.adminReports',
  'routes.forbidden',
  'routes.page'
] as const

export type RouteLabelKey = (typeof routeLabelKeys)[number]

export const getRouteLabelKey = (pathname: string): RouteLabelKey => {
  if (pathname === '/') return 'routes.home'
  if (pathname === '/login') return 'routes.login'
  if (pathname === '/onboarding') return 'routes.onboarding'
  if (pathname === '/reset-password') return 'routes.login'
  if (pathname === '/verify-email') return 'routes.login'
  if (pathname === '/dashboard') return 'routes.dashboard'
  if (pathname === '/practice') return 'routes.practiceSetup'
  if (pathname.startsWith('/practice/session/')) return 'routes.practiceSession'
  if (pathname.startsWith('/practice/result/')) return 'routes.result'
  if (pathname === '/wrong-notes') return 'routes.wrongNoteCenter'
  if (pathname === '/wrong-notes/history') return 'routes.wrongNoteCenter'
  if (pathname.startsWith('/wrong-notes/')) return 'routes.wrongNoteDetail'
  if (pathname === '/bookmarks') return 'routes.bookmarks'
  if (pathname === '/legal') return 'routes.legal'
  if (pathname === '/account') return 'routes.account'
  if (pathname === '/account/data') return 'routes.accountData'
  if (pathname === '/support') return 'routes.support'
  if (pathname === '/subjects') return 'routes.subjects'
  if (pathname === '/admin/questions/new') return 'routes.adminQuestionNew'
  if (pathname === '/admin/questions/import') {
    return 'routes.adminQuestionImport'
  }
  if (pathname.startsWith('/admin/questions/')) {
    return 'routes.adminQuestionDetail'
  }
  if (pathname === '/admin/questions') return 'routes.adminQuestions'
  if (pathname === '/admin/audit-log') return 'routes.adminAudit'
  if (pathname.startsWith('/admin/reports/')) {
    return 'routes.adminReportDetail'
  }
  if (pathname === '/admin/reports') return 'routes.adminReports'
  if (pathname === '/forbidden') return 'routes.forbidden'
  return 'routes.page'
}
