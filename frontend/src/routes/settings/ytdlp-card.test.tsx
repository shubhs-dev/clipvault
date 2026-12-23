import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, renderWithClient, stubApi } from '@/test/render'
import { YtdlpCard } from './ytdlp-card'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the per-site yt-dlp options' settings", () => {
  it("saves, edits and removes a site's options, and shows why some are refused", async () => {
    const sites: Record<string, string> = { 'devtube.example': '--retries 20' }
    const answer = () => json(200, { sites, command: 'yt-dlp --newline <link>' })
    const sent: unknown[] = []
    stubApi({
      'GET /api/settings/ytdlp': answer,
      'POST /api/settings/ytdlp': async (request) => {
        const body = (await request.json()) as { site: string; options: string }
        sent.push(body)
        if (body.options.includes('--exec')) return json(400, { error: "--exec can't be used here" })
        if (body.options) sites[body.site] = body.options
        else delete sites[body.site]
        return answer()
      },
    })
    const user = userEvent.setup()
    renderWithClient(<YtdlpCard />)
    const list = await screen.findByRole('list', { name: 'Sites with options' })
    expect(within(list).getByText('--retries 20')).toBeInTheDocument()
    expect(screen.getByText('yt-dlp --newline <link>')).toBeInTheDocument()

    // Edit fills the form with what's there.
    await user.click(screen.getByRole('button', { name: "Edit devtube.example's options" }))
    const options = screen.getByRole('textbox', { name: 'Options' })
    expect(screen.getByRole('textbox', { name: 'Site' })).toHaveValue('devtube.example')
    expect(options).toHaveValue('--retries 20')
    // Refused: said beside the field, and nothing typed is lost.
    await user.clear(options)
    await user.type(options, '--exec ls')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText("--exec can't be used here")).toBeInTheDocument()
    expect(options).toHaveValue('--exec ls')

    await user.clear(options)
    await user.type(options, '--force-ipv4')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await within(list).findByText('--force-ipv4')).toBeInTheDocument()
    expect(options).toHaveValue('')

    await user.click(screen.getByRole('button', { name: "Remove devtube.example's options" }))
    expect(await screen.findByText(/None: every site/)).toBeInTheDocument()
    expect(sent.at(-1)).toEqual({ site: 'devtube.example', options: '' })
  })
})
