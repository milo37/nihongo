import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { appRoutes } from '@/router'
import { ToastProvider } from '@nihongo/browser/common/components/Toast'
import { queryClient } from '@nihongo/browser/libs/queryClient'
import { I18nProvider } from '@nihongo/browser/provider/I18nProvider'

afterEach(cleanup)

const renderAt = (path: string) =>
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <ToastProvider>
          <RouterProvider
            router={createMemoryRouter(appRoutes, { initialEntries: [path] })}
          />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  )

describe('subjects page (#1268)', () => {
  it('lists the four subjects with their one-line descriptions and a way to start', async () => {
    renderAt('/subjects')
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'JLPT 과목별 문제 유형'
      })
    ).toBeInTheDocument()
    // One section: each subject is a bold name over its one-line description.
    const names = [
      ...document.querySelectorAll('.operations-section strong')
    ].map((node) => node.textContent)
    expect(names).toEqual(['문자·어휘', '문법', '독해', '청해'])
    expect(screen.getByText('대화·설명 듣고 답하기')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '문제 풀기' })).toHaveAttribute(
      'href',
      '/practice'
    )
    expect(document.title).toBe('과목 소개 | 하루마루')
  })
})
