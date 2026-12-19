import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, renderWithClient, stubApi } from '@/test/render'
import { LoginPage } from './login'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  navigate.mockReset()
})

async function logIn(password: string) {
  const user = userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime.bind(vi) } : {})
  await user.type(screen.getByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Log in' }))
}

describe('LoginPage', () => {
  it('logs in and goes to the page', async () => {
    const fetchMock = stubApi({ 'POST /api/login': () => json(200, { ok: true }) })
    renderWithClient(<LoginPage />)
    await logIn('secret')
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/add' }))
    const request = fetchMock.mock.calls[0]![0]
    expect(await request.json()).toEqual({ password: 'secret' })
  })

  it('says so for a wrong password and stays on the page', async () => {
    stubApi({ 'POST /api/login': () => json(401, { error: 'wrong password' }) })
    renderWithClient(<LoginPage />)
    await logIn('nope')
    expect(await screen.findByText('Wrong password.')).toBeInTheDocument()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('waits out a 429 before allowing another attempt', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    stubApi({
      'POST /api/login': () =>
        json(429, { error: 'too many wrong passwords — try again in 3 s' }, { 'Retry-After': '3' }),
    })
    renderWithClient(<LoginPage />)
    await logIn('nope')
    expect(await screen.findByText('Too many wrong passwords. Try again in 3 s.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled()
    await vi.advanceTimersByTimeAsync(3000)
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeEnabled()
    expect(screen.queryByText(/Try again in/)).not.toBeInTheDocument()
  })

  it('explains a server with no password yet', async () => {
    stubApi({ 'POST /api/login': () => json(503, { error: 'no password is set' }) })
    renderWithClient(<LoginPage />)
    await logIn('x')
    expect(await screen.findByText(/run clipvault -k on the Mac/)).toBeInTheDocument()
  })

  it('asks for a password before sending anything', async () => {
    const fetchMock = stubApi({})
    renderWithClient(<LoginPage />)
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(await screen.findByText('Enter the password.')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
