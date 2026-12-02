export const serverStateQueryKeys = {
  adminQuestion: {
    all: () => ['admin-content', 'questions'] as const,
    lists: () => ['admin-content', 'questions', 'list'] as const,
    details: () => ['admin-content', 'questions', 'detail'] as const,
    detail: (questionId: string) =>
      ['admin-content', 'questions', 'detail', questionId] as const
  },
  bookmark: { all: () => ['bookmark'] as const },
  // Public and the same for everyone, so sign-in changes need not clear it.
  dailyQuestion: (level: string) => ['daily-question', level] as const,
  // JLP-1001: public too; which subjects have questions now.
  questionSubjects: () => ['question-subjects'] as const,
  study: {
    all: () => ['study'] as const,
    sessions: () => ['study', 'sessions'] as const,
    session: (sessionId: string) =>
      ['study', 'sessions', 'get-session', sessionId] as const,
    draft: (sessionId: string) =>
      ['study', 'sessions', sessionId, 'draft'] as const,
    resumableSessions: () => ['study', 'sessions', 'resumable'] as const,
    resumable: (params: { page: number; pageSize: number }) =>
      [
        'study',
        'sessions',
        'resumable',
        { page: params.page, pageSize: params.pageSize }
      ] as const,
    result: (sessionId: string) => ['study', 'get-result', sessionId] as const,
    guestAllowance: () => ['study', 'guest-allowance'] as const
  },
  wrongNote: {
    all: () => ['wrong-note'] as const,
    historicalLists: () => ['wrong-note', 'historical-list'] as const,
    details: () => ['wrong-note', 'detail'] as const,
    detail: (questionId: string) =>
      ['wrong-note', 'detail', questionId] as const,
    memos: () => ['wrong-note', 'memo'] as const,
    memo: (questionId: string) => ['wrong-note', 'memo', questionId] as const,
    reviewEvents: () => ['wrong-note', 'review-events'] as const,
    reviewEventConnection: (questionId: string, pageSize: number) =>
      ['wrong-note', 'review-events', questionId, { pageSize }] as const
  },
  dashboard: {
    all: () => ['dashboard'] as const
  }
} as const
