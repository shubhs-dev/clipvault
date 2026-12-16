import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { video } from '@/test/fixtures'
import { FrameCompare } from './frame-compare'
import { mayNotLineUp, moments } from './frames'

const copies = [
  { label: 'Copy 1', video: video(1, { duration: 120 }) },
  { label: 'Copy 2', video: video(2, { duration: 120.4 }) },
]
const frame = (name: RegExp) => screen.getByRole('img', { name, hidden: true })

describe('the moments to compare at', () => {
  it('are the same seconds in every copy, inside the shortest', () => {
    const at = moments([{ duration: 120 }, { duration: 60 }, { duration: 0 }])
    expect(at).toHaveLength(12)
    expect(at[0]).toBe(2.5)
    expect(Math.max(...at)).toBeLessThan(60)
    expect(moments([{ duration: 0 }])).toEqual([0])
  })

  it('may not line up when the lengths are apart or unknown', () => {
    expect(mayNotLineUp([{ duration: 120 }, { duration: 120.4 }])).toBe(false)
    expect(mayNotLineUp([{ duration: 120 }, { duration: 123 }])).toBe(true)
    expect(mayNotLineUp([{ duration: 120 }, { duration: 0 }])).toBe(true)
  })
})

describe('comparing frames', () => {
  it('loads the same second of every copy and flips between them in place', async () => {
    render(<FrameCompare copies={copies} onClose={vi.fn()} />)
    expect(frame(/^Copy 1/)).toHaveAttribute('src', '/api/frame?id=1&at=65.000')
    expect(frame(/^Copy 2/)).toHaveAttribute('src', '/api/frame?id=2&at=65.000')
    fireEvent.load(frame(/^Copy 1/))
    fireEvent.load(frame(/^Copy 2/))
    expect(frame(/^Copy 1/)).not.toHaveClass('invisible')
    expect(frame(/^Copy 2/)).toHaveClass('invisible')
    await userEvent.click(screen.getByRole('button', { name: 'Show the next copy' }))
    expect(frame(/^Copy 1/)).toHaveClass('invisible')
    expect(frame(/^Copy 2/)).not.toHaveClass('invisible')
    expect(screen.getByRole('button', { name: /^Copy 2/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('never shows a frame of the moment before while the new one loads', async () => {
    render(<FrameCompare copies={copies} onClose={vi.fn()} />)
    fireEvent.load(frame(/^Copy 1/))
    await userEvent.click(screen.getByRole('button', { name: 'Later moment' }))
    expect(frame(/^Copy 1/)).toHaveAttribute('src', '/api/frame?id=1&at=75.000')
    expect(frame(/^Copy 1/)).toHaveClass('invisible')
    fireEvent.load(frame(/^Copy 1/))
    expect(frame(/^Copy 1/)).not.toHaveClass('invisible')
  })

  it('says when a copy has no frame there', () => {
    render(<FrameCompare copies={copies} onClose={vi.fn()} />)
    fireEvent.error(frame(/^Copy 1/))
    expect(screen.getByText('This copy has no frame to read here.')).toBeInTheDocument()
  })
})
