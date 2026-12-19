import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { ApiError } from '@/api/client'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'

const schema = z.object({ password: z.string().min(1, 'Enter the password.') })
type LoginValues = z.infer<typeof schema>

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Wrong password.'
    if (error.status === 503) return 'No password is set yet: run clipvault -k on the Mac.'
  }
  return error instanceof Error ? error.message : 'Could not log in.'
}

/** Seconds left until `until` (a Date.now() value), ticking once a second. */
function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until === null) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [until])
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000))
}

export function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // After too many wrong passwords the server makes each attempt wait (429 + Retry-After);
  // the button waits too, rather than sending attempts that can only be refused.
  const [waitUntil, setWaitUntil] = useState<number | null>(null)
  const secondsLeft = useSecondsLeft(waitUntil)

  const {
    control,
    handleSubmit,
    setError,
    setFocus,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { password: '' },
  })

  const login = useMutation({
    mutationFn: (password: string) => endpoints.login(password),
    meta: { quiet: true },
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: keys.me })
      await navigate({ to: '/add' })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 429 && error.retryAfter) {
        setWaitUntil(Date.now() + error.retryAfter * 1000)
        setError('root', { message: '' })
      } else {
        setWaitUntil(null)
        setError('root', { message: messageFor(error) })
      }
      setFocus('password', { shouldSelect: true })
    },
  })

  const waiting = secondsLeft > 0
  const rootMessage = waiting ? `Too many wrong passwords. Try again in ${secondsLeft} s.` : errors.root?.message

  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>clipvault</CardTitle>
          <CardDescription>Log in to see the library.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(({ password }) => login.mutate(password))} className="flex flex-col gap-4">
            <Controller
              name="password"
              control={control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="password">Password</FieldLabel>
                  <Input
                    {...field}
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    autoFocus
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.error && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
            {rootMessage && <FieldError>{rootMessage}</FieldError>}
            <Button type="submit" disabled={login.isPending || waiting}>
              {login.isPending && <Spinner data-icon="inline-start" aria-hidden />}
              {login.isPending ? 'Logging in…' : 'Log in'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
