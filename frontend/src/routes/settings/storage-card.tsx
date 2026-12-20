import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { HardDrive, Laptop } from 'lucide-react'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import type { LibraryDisk, State, Storage } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { clockTime } from '@/lib/format'
import { diskProblem } from '@/lib/storage'

const storageOf = (s: State) => ({
  storage: s.storage,
  disk: s.library_disk ?? 'present',
  folder: s.download_folder ?? null,
})

/** Why the database can't move now, or ''. */
function switchBlocked(storage: Storage, disk: LibraryDisk): string {
  if (storage.conflict) return 'Settle which copy of the database to keep first (the banner at the top).'
  const problem = diskProblem(disk)
  return problem ? `${problem} Moving the database needs it.` : ''
}

function backupLine(storage: Storage): string {
  if (storage.backup_error) return storage.backup_error
  if (storage.backed_up) return `Backed up to the disk at ${clockTime(storage.backed_up)}.`
  return "Backed up to the disk while it's connected."
}

const folderSchema = z.object({ path: z.string().trim() })
type FolderValues = z.infer<typeof folderSchema>

/** Where the library's database lives (its disk, or this Mac with a backup on the disk), the
 * switch between them, and the Mac folder downloads go to while the disk is away. */
export function StorageCard() {
  const live = useLiveSelect(storageOf)
  const move = useMutation({ mutationFn: endpoints.setStorage, meta: { quiet: true } })
  if (!live?.storage) return null
  const { storage, disk, folder } = live
  const onMac = storage.mode === 'mac'
  const busy = storage.switching ?? storage.resolving
  const blocked = switchBlocked(storage, disk)
  const to = onMac ? 'disk' : 'mac'

  return (
    <Card>
      <CardHeader>
        <CardTitle>Where the library lives</CardTitle>
        <CardDescription>
          On its disk, everything clipvault knows travels with the disk. On this Mac, the library keeps working while
          its disk is away (downloads go to a folder here), and the disk carries a backup that's brought up to date
          whenever it's connected.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="flex items-start gap-3">
          {onMac ? <Laptop className="mt-0.5 size-5 shrink-0" /> : <HardDrive className="mt-0.5 size-5 shrink-0" />}
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm font-medium">{onMac ? 'On this Mac' : "On the library's disk"}</p>
            <p className="text-muted-foreground font-mono text-xs break-all">{storage.database}</p>
            {onMac && (
              <p
                className={storage.backup_error ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}
                role={storage.backup_error ? 'alert' : undefined}
              >
                {backupLine(storage)}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          {busy ? (
            <p className="flex items-center gap-2 text-sm">
              <Spinner />
              {storage.switching
                ? `Moving the database ${storage.switching === 'mac' ? 'to this Mac' : 'to its disk'}…`
                : 'Settling which copy to keep…'}
            </p>
          ) : (
            <ConfirmDialog
              trigger={
                <Button variant="outline" className="self-start" disabled={!!blocked}>
                  {onMac ? 'Move it back to the disk' : 'Keep it on this Mac'}
                </Button>
              }
              title={onMac ? 'Move the database back to its disk?' : 'Keep the database on this Mac?'}
              description={
                onMac
                  ? "Downloads pause while a last backup brings the disk's copy up to date; clipvault then works on the disk's copy, and this Mac's goes to the Trash."
                  : "Downloads pause while the disk's database and previews are copied to this Mac; clipvault then works on that copy, and backs it up to the disk while it's connected."
              }
              confirmLabel={onMac ? 'Move to the disk' : 'Keep on this Mac'}
              onConfirm={() =>
                move.mutateAsync(to).then(() => toast.success(to === 'mac' ? 'Kept on this Mac' : 'Moved to the disk'))
              }
            />
          )}
          {blocked && !busy && <p className="text-muted-foreground text-xs">{blocked}</p>}
        </div>

        {onMac && <DownloadFolderField folder={folder} />}
      </CardContent>
    </Card>
  )
}

function DownloadFolderField({ folder }: { folder: string | null }) {
  const save = useMutation({ mutationFn: endpoints.setDownloadFolder })
  const { control, handleSubmit, reset } = useForm<FolderValues>({
    resolver: zodResolver(folderSchema),
    values: { path: folder ?? '' },
  })
  const apply = (path: string | null) =>
    save.mutate(path, {
      onSuccess: ({ download_folder }) => {
        reset({ path: download_folder ?? '' })
        toast.success(download_folder ? `Downloads go to ${download_folder} while the disk is away` : 'Folder cleared')
      },
    })
  return (
    <form
      noValidate
      aria-label="Download folder"
      className="flex flex-col gap-2"
      onSubmit={handleSubmit((v) => apply(v.path || null))}
    >
      <Controller
        name="path"
        control={control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-1">
            <FieldLabel htmlFor="download-folder">While the disk is away, download to</FieldLabel>
            <Input
              {...field}
              id="download-folder"
              placeholder="~/Downloads/clipvault"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={fieldState.invalid}
            />
            <FieldDescription>
              A folder on this Mac, outside the library. What's downloaded there waits on the Downloads page until you
              move it into the library. With none, downloads wait for the disk.
            </FieldDescription>
            {fieldState.error && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="outline" disabled={save.isPending}>
          Save
        </Button>
        {folder && (
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => apply(null)}>
            Clear
          </Button>
        )}
      </div>
    </form>
  )
}
