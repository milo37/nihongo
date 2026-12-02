import { render, screen } from '@testing-library/react'
import { JaText } from '@common/components/JaText'

const html = (node: Parameters<typeof render>[0]) =>
  render(node).container.innerHTML

describe('JaText ruby (#1182)', () => {
  it('renders as before without readings', () => {
    const text = '「東京」へ行く。'
    expect(html(<JaText ruby={[]} text={text} />)).toBe(
      html(<JaText text={text} />)
    )
  })

  it('puts the readings over their groups', () => {
    const { container } = render(
      <JaText
        ruby={[
          { from: 0, to: 2, reading: 'きょう' },
          { from: 3, to: 4, reading: 'あめ' }
        ]}
        text="今日は雨です"
      />
    )
    expect(
      [...container.querySelectorAll('ruby')].map((ruby) => ruby.innerHTML)
    ).toEqual([
      '今日<rt aria-hidden="true">きょう</rt>',
      '雨<rt aria-hidden="true">あめ</rt>'
    ])
    expect(container.textContent).toBe('今日きょうは雨あめです')
  })

  it('keeps a whole reading inside a held bracket piece', () => {
    const { container } = render(
      <JaText
        ruby={[{ from: 1, to: 3, reading: 'とうきょう' }]}
        text="「東京」へ"
      />
    )
    const held = container.querySelectorAll('span.ja-held')
    // 「東 is held with its bracket; the piece grows to hold 東京, and 京」
    // joins it, so the reading never splits.
    expect([...held].map((span) => span.innerHTML)).toEqual([
      '「<ruby>東京<rt aria-hidden="true">とうきょう</rt></ruby>」'
    ])
  })
})

describe('JaText reading mark (#1183)', () => {
  it('wraps only the marked part, inside a reading group too', () => {
    const { container } = render(
      <JaText
        mark={{ from: 1, to: 3 }}
        ruby={[{ from: 0, to: 2, reading: 'きょう' }]}
        text="今日は雨"
      />
    )
    expect(
      [...container.querySelectorAll('.study-read-mark')].map(
        (span) => span.textContent
      )
    ).toEqual(['日', 'は'])
    expect(container.textContent).toBe('今日きょうは雨')
  })

  it('marks text without readings', () => {
    const { container } = render(
      <JaText mark={{ from: 2, to: 3 }} text="今日は雨" />
    )
    expect(container.querySelector('.study-read-mark')?.textContent).toBe('は')
    expect(container.textContent).toBe('今日は雨')
  })
})

describe('JaText accessible name (#1413)', () => {
  it('keeps the readings out of a heading name', () => {
    const text = '「川」の 読み方は どれですか。'
    render(
      <h2>
        <JaText
          ruby={[
            { from: 1, to: 2, reading: 'かわ' },
            { from: 5, to: 6, reading: 'よ' },
            { from: 7, to: 8, reading: 'かた' }
          ]}
          text={text}
        />
      </h2>
    )
    // jsdom spaces around <ruby> (it has no ruby layout), so compare
    // without spaces; the browser name is checked in the accessibility e2e.
    const bare = (value: string) => value.replace(/\s+/gu, '')
    expect(
      screen.getByRole('heading', {
        name: (name) => bare(name) === bare(text)
      })
    ).toBeVisible()
  })
})
