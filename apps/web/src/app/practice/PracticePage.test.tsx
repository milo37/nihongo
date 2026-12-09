import { QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { PracticePage } from '@app/practice/page'
import { mockServer } from '@/test/server'
import { mockDatabase } from '@mocks/repository/mockDatabase'
import { mockGuestAllowance } from '@mocks/handlers/guestAllowanceHandlers'
import { ToastProvider } from '@nihongo/browser/common/components/Toast'
import { queryClient } from '@nihongo/browser/libs/queryClient'
import { I18nProvider } from '@nihongo/browser/provider/I18nProvider'
import { ProtectedRouteProvider } from '@nihongo/browser/provider/ProtectedRouteProvider'
import { AuthErrorHandlerProvider } from '@nihongo/browser/provider/AuthErrorHandlerProvider'
import { GUEST_SESSION_QUESTION_LIMIT } from '@nihongo/contracts/study/guest-limits'

// #1368: listening is open in the app; these tests start with the switch off
// (the closed case stays covered) and the #1368 v7 tests turn it on.
const listeningRelease = vi.hoisted(() => ({ open: false }))
vi.mock('@app/practice/practiceSetupOptions', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@app/practice/practiceSetupOptions')>()
  return {
    ...actual,
    get isListeningReleased() {
      return listeningRelease.open
    }
  }
})
afterEach(() => {
  listeningRelease.open = false
})

const renderPractice = (search: string, { globalErrors = false } = {}) => {
  const router = createMemoryRouter(
    [
      {
        path: '/practice',
        element: (
          <ProtectedRouteProvider>
            {globalErrors ? <AuthErrorHandlerProvider /> : null}
            <PracticePage />
          </ProtectedRouteProvider>
        )
      },
      {
        path: '/practice/session/:sessionId',
        element: <h1>학습 세션 도착</h1>
      },
      { path: '/forbidden', element: <h1>접근 금지 도착</h1> },
      { path: '/wrong-notes', element: <h1>오답노트 도착</h1> }
    ],
    { initialEntries: [`/practice${search}`] }
  )
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  )
  return router
}

describe('PracticePage setup', () => {
  it('게스트의 기본값은 N5 어휘이고 문제 수는 게스트 한도다', async () => {
    renderPractice('')
    expect(
      await screen.findByRole('button', {
        name: `N5 문자·어휘 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`
      })
    ).toBeInTheDocument()
  })

  it('로그인 사용자의 기본 급수는 목표 급수이고 URL 값이 우선한다', async () => {
    const user = mockDatabase.loginAs('USER')
    expect(user.targetLevel).toBe('N2')
    renderPractice('')
    expect(
      await screen.findByRole('button', { name: 'N2 문자·어휘 10문제 시작' })
    ).toBeInTheDocument()

    cleanup()
    renderPractice('?level=N4&subject=GRAMMAR&count=5')
    // A member starts at 10 each visit; the old count link is ignored.
    expect(
      await screen.findByRole('button', { name: 'N4 문법 10문제 시작' })
    ).toBeInTheDocument()
    const countGroup = screen.getByRole('group', { name: '문제 수' })
    expect(
      within(countGroup).getByRole('radio', { name: '10문제' })
    ).toBeChecked()
    // Picking 20 follows through to the start button (B4 §9).
    await userEvent
      .setup()
      .click(within(countGroup).getByRole('radio', { name: '20문제' }))
    expect(
      screen.getByRole('button', { name: 'N4 문법 20문제 시작' })
    ).toBeInTheDocument()
  })

  it('회원 독해는 5·10문제만 고르고 기본은 5, 다른 과목으로 돌아가면 10이다 (#1244)', async () => {
    mockDatabase.loginAs('USER')
    const user = userEvent.setup()
    renderPractice('?level=N4&subject=GRAMMAR')
    const countGroup = await screen.findByRole('group', { name: '문제 수' })
    await user.click(within(countGroup).getByRole('radio', { name: '20문제' }))
    expect(
      screen.getByRole('button', { name: 'N4 문법 20문제 시작' })
    ).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: /독해/u }))
    expect(
      await screen.findByRole('button', { name: 'N4 독해 5문제 시작' })
    ).toBeInTheDocument()
    expect(
      within(countGroup)
        .getAllByRole('radio')
        .map(
          (radio) =>
            radio.getAttribute('aria-label') ??
            radio.closest('label')?.textContent
        )
    ).toEqual(['5문제', '10문제'])
    expect(
      within(countGroup).getByRole('radio', { name: '5문제' })
    ).toBeChecked()

    await user.click(screen.getByRole('radio', { name: /문법/u }))
    expect(
      await screen.findByRole('button', { name: 'N4 문법 10문제 시작' })
    ).toBeInTheDocument()
    expect(
      within(countGroup).getByRole('radio', { name: '20문제' })
    ).toBeInTheDocument()
  })

  it('게스트에게 청해는 잠긴 칸이고 누르면 회원 안내가 열리며, 독해 풀러 가기는 독해를 고른다 (#1368 v7)', async () => {
    listeningRelease.open = true
    const user = userEvent.setup()
    renderPractice('?subject=LISTENING')
    // A guest's link to listening opens the default subject.
    expect(
      await screen.findByRole('button', {
        name: `N5 문자·어휘 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`
      })
    ).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /청해/u })).toBeNull()
    const locked = screen.getByRole('button', { name: /^청해 .*회원 전용$/ })
    expect(locked).toHaveAttribute('aria-disabled', 'true')

    await user.click(locked)
    const dialog = await screen.findByRole('dialog', {
      name: '회원이 되면 들을 수 있어요'
    })
    expect(
      within(dialog).getByRole('link', { name: '가입하고 듣기' })
    ).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent('/practice?subject=LISTENING')}`
    )
    expect(within(dialog).getByRole('link', { name: '로그인' })).toBeVisible()

    await user.click(
      within(dialog).getByRole('button', { name: '독해 풀러 가기' })
    )
    expect(
      await screen.findByRole('button', {
        name: `N5 독해 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`
      })
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /독해/u })).toBeChecked()
  })

  it('회원은 청해를 고를 수 있고 청해 세트는 5문제다 (#1368 v7)', async () => {
    listeningRelease.open = true
    mockDatabase.loginAs('USER')
    const user = userEvent.setup()
    renderPractice('?level=N3')
    await user.click(await screen.findByRole('radio', { name: /청해/u }))
    expect(
      await screen.findByRole('button', { name: 'N3 청해 5문제 시작' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /^청해 .*회원 전용$/ })
    ).toBeNull()
  })

  it('청해 공개 전에는 서버가 청해를 주더라도 회원·게스트 모두 「공개 예정」이고 눌러도 아무 일 없다', async () => {
    const user = userEvent.setup()
    renderPractice('?subject=LISTENING')
    const guestCell = await screen.findByRole('button', {
      name: /^청해 .*공개 예정$/u
    })
    expect(guestCell).toHaveAttribute('aria-disabled', 'true')
    await user.click(guestCell)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    cleanup()

    mockDatabase.loginAs('USER')
    renderPractice('?level=N3&subject=LISTENING')
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'N3 문자·어휘 10문제 시작' })
      ).toBeInTheDocument()
    })
    expect(screen.queryByRole('radio', { name: /청해/u })).toBeNull()
    await user.click(
      screen.getByRole('button', { name: /^청해 .*공개 예정$/u })
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('청해 문항이 없으면 게스트에게도 청해 칸은 「공개 예정」이고, 눌러도 아무 일 없다 (JLP-1001)', async () => {
    mockServer.use(
      http.get('*/api/v1/question-subjects', () =>
        HttpResponse.json({ subjects: ['VOCABULARY', 'GRAMMAR', 'READING'] })
      )
    )
    renderPractice('?subject=LISTENING')
    expect(
      await screen.findByRole('button', {
        name: `N5 문자·어휘 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`
      })
    ).toBeInTheDocument()
    const upcoming = await screen.findByRole('button', {
      name: /^청해 .*공개 예정$/u
    })
    expect(upcoming).toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.queryByRole('button', { name: /^청해 .*회원 전용$/u })
    ).toBeNull()
    // 2×2 stays: three choices plus the upcoming cell.
    expect(
      screen.getAllByRole('radio', { name: /문자·어휘|문법|독해/u })
    ).toHaveLength(3)
    await userEvent.setup().click(upcoming)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('청해 문항이 없으면 회원의 청해 주소도 기본 과목으로 열고 청해 칸은 「공개 예정」이다 (JLP-1001)', async () => {
    let created = false
    mockServer.use(
      http.get('*/api/v1/question-subjects', () =>
        HttpResponse.json({ subjects: ['VOCABULARY', 'GRAMMAR', 'READING'] })
      ),
      http.post('*/api/v1/study-sessions', () => {
        created = true
        return HttpResponse.json({}, { status: 500 })
      })
    )
    mockDatabase.loginAs('USER')
    renderPractice('?level=N3&subject=LISTENING')
    // Signing in clears the cache, so wait for the list read after it.
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'N3 문자·어휘 10문제 시작' })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: /^청해 .*공개 예정$/u })
      ).toBeInTheDocument()
    })
    expect(screen.queryByRole('radio', { name: /청해/u })).toBeNull()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /^청해 .*공개 예정$/u }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(created).toBe(false)
  })

  it('과목 목록을 못 받으면 청해 칸을 「공개 예정」으로 둔다 (JLP-1001)', async () => {
    mockServer.use(
      http.get('*/api/v1/question-subjects', () =>
        HttpResponse.json(
          {
            code: 'SERVICE_UNAVAILABLE',
            message: 'synthetic',
            requestId: crypto.randomUUID(),
            retryable: true
          },
          { status: 503 }
        )
      )
    )
    mockDatabase.loginAs('USER')
    renderPractice('?level=N3&subject=LISTENING')
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'N3 문자·어휘 10문제 시작' })
      ).toBeInTheDocument()
    )
    expect(
      screen.getByRole('button', { name: /^청해 .*공개 예정$/u })
    ).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /청해/u })).toBeNull()
  })

  it('독해 10을 고르고 어휘에 갔다 독해로 돌아오면 기본 5로 돌아온다 (#1244)', async () => {
    mockDatabase.loginAs('USER')
    const user = userEvent.setup()
    renderPractice('?level=N4&subject=READING')
    const countGroup = await screen.findByRole('group', { name: '문제 수' })
    await user.click(within(countGroup).getByRole('radio', { name: '10문제' }))
    expect(
      screen.getByRole('button', { name: 'N4 독해 10문제 시작' })
    ).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: /문자·어휘/u }))
    expect(
      await screen.findByRole('button', { name: 'N4 문자·어휘 10문제 시작' })
    ).toBeInTheDocument()
    expect(
      within(countGroup).getByRole('radio', { name: '10문제' })
    ).toBeChecked()

    await user.click(screen.getByRole('radio', { name: /독해/u }))
    expect(
      await screen.findByRole('button', { name: 'N4 독해 5문제 시작' })
    ).toBeInTheDocument()
    expect(
      within(countGroup).getByRole('radio', { name: '5문제' })
    ).toBeChecked()
  })

  it('목표 급수가 없으면 이 기기에서 마지막에 시작한 급수·과목을 기본으로 쓴다', async () => {
    const router = renderPractice('?level=N3&subject=GRAMMAR')
    const start = await screen.findByRole('button', {
      name: 'N3 문법 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    expect(await screen.findByText('학습 세션 도착')).toBeInTheDocument()
    expect(router.state.location.pathname).toMatch(/^\/practice\/session\//u)

    cleanup()
    renderPractice('')
    expect(
      await screen.findByRole('button', {
        name: new RegExp(
          `^N3 문법 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`,
          'u'
        )
      })
    ).toBeInTheDocument()

    // A target level still wins over the last level; the subject stays.
    cleanup()
    mockDatabase.loginAs('USER')
    renderPractice('')
    expect(
      await screen.findByRole('button', { name: 'N2 문법 10문제 시작' })
    ).toBeInTheDocument()
  })

  it('사용자 정보가 늦게 오면 기본 급수를 기다렸다가 한 번만 정한다', async () => {
    let releaseMe = (): void => undefined
    const meGate = new Promise<void>((resolve) => {
      releaseMe = resolve
    })
    // Hold /me, then fall through to the normal mock answer.
    mockServer.use(
      http.get('*/api/v1/me', async () => {
        await meGate
        return undefined
      })
    )
    mockDatabase.loginAs('USER')
    renderPractice('')
    const level = await screen.findByRole('group', { name: '급수' })
    const start = screen.getByRole('button', { name: '불러오는 중…' })
    expect(start).toBeDisabled()
    expect(within(level).queryByRole('radio', { checked: true })).toBeNull()
    expect(screen.queryByText(/N5 어휘/)).not.toBeInTheDocument()

    releaseMe()
    expect(
      await screen.findByRole('button', { name: 'N2 문자·어휘 10문제 시작' })
    ).toBeEnabled()
    expect(
      within(level).getByRole('radio', { checked: true })
    ).toHaveAccessibleName('N2')
  })

  it('URL에 급수가 있으면 사용자 정보를 기다리지 않고 그 급수를 보여 준다', async () => {
    mockServer.use(http.get('*/api/v1/me', () => new Promise<never>(() => {})))
    mockDatabase.loginAs('USER')
    renderPractice('?level=N4')
    const level = await screen.findByRole('group', { name: '급수' })
    expect(
      within(level).getByRole('radio', { checked: true })
    ).toHaveAccessibleName('N4')
  })

  it('풀던 세트가 있어도 시작이 유일한 채운 버튼이고 이어 풀기는 테두리 한 줄이다 (JLP-872)', async () => {
    mockDatabase.loginAs('USER')
    mockServer.use(
      http.get('*/api/v1/study-sessions', () =>
        HttpResponse.json(
          {
            items: [
              {
                id: crypto.randomUUID(),
                level: 'N5',
                subject: 'VOCABULARY',
                mode: 'RANDOM',
                status: 'IN_PROGRESS',
                actualCount: 10,
                startedAt: '2026-10-12T01:00:00Z',
                expiresAt: '2026-10-14T01:00:00Z',
                practiceContractVersion: 2,
                draftRevision: 1,
                draftSavedAt: '2026-10-12T01:05:00Z',
                currentOrdinal: 3,
                resumeAvailability: 'SERVER'
              }
            ],
            total: 1,
            page: 1,
            pageSize: 1
          },
          {
            headers: {
              'Cache-Control': 'private, no-store',
              'X-Nihongo-Practice-Contract': '2'
            }
          }
        )
      )
    )
    renderPractice('?level=N5&subject=VOCABULARY')
    const resume = await screen.findByRole('link', { name: '이어 풀기' })
    expect(screen.getByText('10문제 중 3번까지')).toBeInTheDocument()
    // No mode and saved-time line; no arrow icon.
    expect(screen.queryByText(/에 저장/u)).not.toBeInTheDocument()
    expect(resume.querySelector('svg')).toBeNull()
    expect(resume.className).toContain('ui-btn-outline')
    expect(resume.className).not.toContain('ui-btn-primary')
    const start = screen.getByRole('button', {
      name: 'N5 문자·어휘 10문제 시작'
    })
    expect(start.className).toContain('ui-btn-primary')
    expect(screen.getByRole('button', { name: '버리기' })).toBeVisible()
  })

  it('선택한 조건으로 세션을 만들고 학습 화면으로 이동한다', async () => {
    const router = renderPractice('?level=N5&subject=VOCABULARY&count=5')
    const start = await screen.findByRole('button', {
      name: 'N5 문자·어휘 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    expect(await screen.findByText('학습 세션 도착')).toBeInTheDocument()
    expect(router.state.location.pathname).toMatch(/^\/practice\/session\//u)
  })

  it('게스트가 공유 주소로 잠긴 방식을 열면 게스트 한도 문제 수·무작위로 보여 주고 안내한다 (L12)', async () => {
    const search = '?level=N5&subject=VOCABULARY&count=20&mode=DAILY_REVIEW'
    renderPractice(search)
    const note = await screen.findByText(
      '문제 수와 출제 방식은 로그인하면 고를 수 있어요.'
    )
    const box = note.closest('[role="status"]') as HTMLElement
    expect(within(box).getByRole('link', { name: '로그인' })).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent(`/practice${search}`)}`
    )
    const start = screen.getByRole('button', {
      name: `N5 문자·어휘 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`
    })
    await waitFor(() => expect(start).toBeEnabled())
    // Guests have no mode picker: the review set needs wrong notes.
    expect(
      screen.queryByRole('combobox', { name: '출제 방식', hidden: true })
    ).toBeNull()
  })

  it('게스트에게는 잠긴 선택지가 없다: 출제 방식 칸도 문제 수 칸도 없다 (JLP-823)', async () => {
    renderPractice('?level=N5&subject=VOCABULARY')
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: `N5 문자·어휘 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`
        })
      ).toBeEnabled()
    )
    expect(screen.queryByRole('group', { name: '문제 수' })).toBeNull()
    expect(
      screen.queryByRole('combobox', { name: '출제 방식', hidden: true })
    ).toBeNull()
    expect(screen.queryByText(/로그인하면 사용/u)).toBeNull()
  })

  it('게스트가 한 번이라도 풀면 남은 횟수를 보이고, 0회면 시작 대신 한도 카드를 둔다 (JLP-823)', async () => {
    mockGuestAllowance.setRemaining(1)
    const first = renderPractice('?level=N5&subject=VOCABULARY')
    // The count sits inside the start button; no rule line (plan-notes §4).
    expect(
      await screen.findByRole('button', { name: /문제 시작 1번 남음$/u })
    ).toBeVisible()
    expect(screen.queryByText(/로그인 없이 하루/u)).toBeNull()
    first.dispose()
    cleanup()
    queryClient.clear()

    mockGuestAllowance.setRemaining(0)
    renderPractice('?level=N5&subject=VOCABULARY')
    const card = (
      await screen.findByRole('heading', { name: '오늘 3번을 다 풀었어요' })
    ).closest('section') as HTMLElement
    expect(
      within(card).getByText(
        '로그인하면 계속 풀고, 틀린 문제도 모아 둘 수 있어요.'
      )
    ).toBeVisible()
    expect(
      within(card).getByRole('button', { name: 'Google로 로그인' })
    ).toBeEnabled()
    expect(within(card).getByText('내일 0시에 다시 3번')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /문제 시작/u })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'N5' })).toBeChecked()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('한도 카드의 Google 시작이 실패하면 카드에 줄 없이 토스트로 알린다 (#1292)', async () => {
    mockGuestAllowance.setRemaining(0)
    mockServer.use(
      http.post('*/api/auth/sign-in/social', () =>
        HttpResponse.json(
          { code: 'SSO_UNAVAILABLE', message: 'private' },
          { status: 503 }
        )
      )
    )
    const user = userEvent.setup()
    renderPractice('?level=N5&subject=VOCABULARY')
    const card = (
      await screen.findByRole('heading', { name: '오늘 3번을 다 풀었어요' })
    ).closest('section') as HTMLElement
    await user.click(
      within(card).getByRole('button', { name: 'Google로 로그인' })
    )
    const region = await screen.findByRole('region', { name: '알림' })
    expect(await within(region).findByText(/Google/u)).toBeVisible()
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        within(card).getByRole('button', { name: 'Google로 로그인' })
      ).toBeEnabled()
    )
  })

  it('서버가 하루 상한으로 거절하면 같은 카드를 보이고 금지 화면으로 가지 않는다', async () => {
    mockGuestAllowance.enforce()
    mockGuestAllowance.setRemaining(1)
    mockServer.use(
      http.post('*/api/v1/study-sessions', () => {
        // Another tab used the last try meanwhile.
        mockGuestAllowance.setRemaining(0)
        return HttpResponse.json(
          {
            code: 'GUEST_LIMIT_REACHED',
            message: 'synthetic',
            details: { resetsAt: mockGuestAllowance.resetsAt() },
            requestId: crypto.randomUUID(),
            retryable: false
          },
          { status: 403 }
        )
      })
    )
    const router = renderPractice('?level=N5&subject=VOCABULARY', {
      globalErrors: true
    })
    const start = await screen.findByRole('button', {
      name: 'N5 문자·어휘 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    expect(
      await screen.findByRole('heading', { name: '오늘 3번을 다 풀었어요' })
    ).toBeVisible()
    expect(router.state.location.pathname).toBe('/practice')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('거절에 실린 초기화 시각이 지나면 카드를 걷고 시작 버튼을 돌려준다', async () => {
    mockGuestAllowance.enforce()
    mockGuestAllowance.setRemaining(1)
    const resetsAt = new Date(Date.now() + 1_500).toISOString()
    mockServer.use(
      http.post('*/api/v1/study-sessions', () =>
        HttpResponse.json(
          {
            code: 'GUEST_LIMIT_REACHED',
            message: 'synthetic',
            details: { resetsAt },
            requestId: crypto.randomUUID(),
            retryable: false
          },
          { status: 403 }
        )
      )
    )
    renderPractice('?level=N5&subject=VOCABULARY', { globalErrors: true })
    const name = new RegExp(
      `^N5 문자·어휘 ${GUEST_SESSION_QUESTION_LIMIT}문제 시작`,
      'u'
    )
    const start = await screen.findByRole('button', { name })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    expect(
      await screen.findByRole('heading', { name: '오늘 3번을 다 풀었어요' })
    ).toBeVisible()
    await waitFor(
      () =>
        expect(
          screen.queryByRole('heading', { name: '오늘 3번을 다 풀었어요' })
        ).not.toBeInTheDocument(),
      { timeout: 4_000 }
    )
    expect(await screen.findByRole('button', { name })).toBeEnabled()
  })

  it('기본값으로 시작했는데 공개된 문제가 없으면 그 조건 그대로 안내한다', async () => {
    let requested: unknown
    mockServer.use(
      http.post('*/api/v1/study-sessions', async ({ request }) => {
        requested = await request.json()
        return HttpResponse.json(
          {
            code: 'NO_ELIGIBLE_QUESTIONS',
            message: 'synthetic',
            requestId: crypto.randomUUID()
          },
          { status: 422 }
        )
      })
    )
    mockDatabase.loginAs('USER')
    renderPractice('')
    const user = userEvent.setup()
    const start = await screen.findByRole('button', {
      name: 'N2 문자·어휘 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await user.click(start)
    // JLP-1001: an info toast, not a box on the screen.
    expect(
      await screen.findByText(
        "지금 조건으로는 '랜덤'에서 풀 수 있는 문제가 없어요."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    // #1001: no "check your internet" toast with it.
    expect(
      screen.queryByText('학습을 시작하지 못했어요', { exact: false })
    ).toBeNull()
    expect(requested).toMatchObject({
      level: 'N2',
      subject: 'VOCABULARY',
      count: 10,
      mode: 'RANDOM'
    })
    // Already RANDOM: there is no other mode to offer.
    expect(
      screen.queryByRole('button', { name: '랜덤으로 바꾸기' })
    ).not.toBeInTheDocument()
  })

  it('출제 가능한 문제가 없으면 안내 후 랜덤 모드로 바꿀 수 있다', async () => {
    mockServer.use(
      http.post('*/api/v1/study-sessions', () =>
        HttpResponse.json(
          {
            code: 'NO_ELIGIBLE_QUESTIONS',
            message: 'synthetic',
            requestId: crypto.randomUUID()
          },
          { status: 422 }
        )
      )
    )
    mockDatabase.loginAs('USER')
    const router = renderPractice(
      '?level=N5&subject=VOCABULARY&mode=DAILY_REVIEW'
    )
    const user = userEvent.setup()
    const start = await screen.findByRole('button', {
      name: 'N5 문자·어휘 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await user.click(start)
    expect(
      await screen.findByText(
        '복습할 문제가 없어요. 다른 방식으로 풀어 보세요.'
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '랜덤으로 바꾸기' }))
    await waitFor(() =>
      expect(
        new URLSearchParams(router.state.location.search).get('mode')
      ).toBeNull()
    )
    expect(
      screen.queryByText('복습할 문제가 없어요. 다른 방식으로 풀어 보세요.')
    ).not.toBeInTheDocument()
  })

  const refuseWithSessionCap = (code: string, resetsAt: string) =>
    mockServer.use(
      http.post('*/api/v1/study-sessions', () =>
        HttpResponse.json(
          {
            code,
            message: 'synthetic',
            details: { resetsAt },
            requestId: crypto.randomUUID(),
            retryable: false
          },
          { status: 429, headers: { 'Retry-After': '2' } }
        )
      )
    )

  it('한 시간 세트 상한이면 다시 풀 시각과 오답노트를 토스트로 알린다 (#1006, JLP-1001)', async () => {
    mockDatabase.loginAs('USER')
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString()
    refuseWithSessionCap('STUDY_HOURLY_LIMIT_REACHED', resetsAt)
    const router = renderPractice('?level=N5&subject=VOCABULARY', {
      globalErrors: true
    })
    const name = 'N5 문자·어휘 10문제 시작'
    const start = await screen.findByRole('button', { name })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    // JLP-1001: an info toast, not a box on the screen.
    const notice = (await screen.findByText('잠깐 쉬었다 풀어요')).closest(
      'article'
    ) as HTMLElement
    const time = new Intl.DateTimeFormat('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).format(new Date(resetsAt))
    expect(notice).toHaveTextContent(
      `한 시간에 풀 수 있는 새 세트를 다 풀었어요. ${time}부터 다시 풀 수 있어요. 오답노트 복습은 지금도 할 수 있어요.`
    )
    // No cap numbers (the reset time itself may hold them, so it is cut
    // out first), and no box or shared error banner.
    expect(notice.textContent?.replace(time, '')).not.toMatch(/20|60/u)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/practice')
    await userEvent
      .setup()
      .click(within(notice).getByRole('button', { name: '오답노트' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/wrong-notes')
    )
  })

  it('하루 세트 상한이면 내일 또 풀자고 안내한다 (#1006)', async () => {
    mockDatabase.loginAs('USER')
    refuseWithSessionCap(
      'STUDY_DAILY_LIMIT_REACHED',
      new Date(Date.now() + 3_600_000).toISOString()
    )
    renderPractice('?level=N5&subject=VOCABULARY', { globalErrors: true })
    const start = await screen.findByRole('button', {
      name: 'N5 문자·어휘 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    const notice = (
      await screen.findByText('오늘은 여기까지 풀었어요')
    ).closest('article') as HTMLElement
    expect(notice).toHaveTextContent(
      '오늘 풀 수 있는 새 세트를 다 풀었어요. 내일 또 풀어요. 오답노트 복습은 지금도 할 수 있어요.'
    )
    expect(
      within(notice).getByRole('button', { name: '오답노트' })
    ).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('이용이 제한된 계정이면 일반 오류 대신 제한 안내를 보여 준다', async () => {
    const restricted = mockDatabase.loginAs('USER')
    mockDatabase.setAccountRestricted(restricted.id, true)
    const router = renderPractice('?level=N5&subject=VOCABULARY', {
      globalErrors: true
    })
    const start = await screen.findByRole('button', {
      name: 'N5 문자·어휘 10문제 시작'
    })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.setup().click(start)
    // JLP-1001: a toast, not a box.
    expect(
      await screen.findByText(
        '지금은 이용이 잠시 제한된 계정이에요. 제한이 풀리면 다시 학습하고 신고할 수 있어요.'
      )
    ).toBeInTheDocument()
    expect(screen.queryByText('처리하지 못했어요')).toBeNull()
    // The global 403 handler must keep the restricted member on this screen.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(router.state.location.pathname).toBe('/practice')
    expect(screen.queryByText('접근 금지 도착')).toBeNull()
  })
})
