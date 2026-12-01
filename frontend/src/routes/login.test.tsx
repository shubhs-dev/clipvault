import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { LoginPage } from './login'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))

afterEach(() => vi.unstubAllGlobals())

it('shows a clear error for a wrong password and stays on the page', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('{"error":"bad"}', { status: 401 })),
  )
  render(<LoginPage />)
  await userEvent.type(screen.getByLabelText('Password'), 'nope')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByText('Wrong password.')).toBeInTheDocument()
  expect(navigate).not.toHaveBeenCalled()
})
