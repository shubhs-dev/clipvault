import { getRouteApi } from '@tanstack/react-router'
import { thumbUrl } from '@/api/client'
import { useLibrary } from '@/api/queries'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { humanDuration, humanSize } from '@/lib/format'

const route = getRouteApi('/_app/library')

export function LibraryPage() {
  // Filters live in the URL (`/library?person=…`), so a filtered view can be bookmarked.
  const search = route.useSearch()
  const { data, error, isPending } = useLibrary(search)

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Library</h1>
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {data.total} videos shown · {data.library.videos} in the library ({humanSize(data.library.size)})
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24" />
                <TableHead>Name</TableHead>
                <TableHead className="hidden sm:table-cell">Length</TableHead>
                <TableHead className="hidden sm:table-cell">Size</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.videos.map((v) => (
                <TableRow key={v.path}>
                  <TableCell>
                    <img
                      src={thumbUrl(v)}
                      alt=""
                      loading="lazy"
                      className="bg-muted aspect-video w-20 rounded object-cover"
                    />
                  </TableCell>
                  <TableCell className="whitespace-normal">{v.filename}</TableCell>
                  <TableCell className="hidden sm:table-cell">{humanDuration(v.duration)}</TableCell>
                  <TableCell className="hidden sm:table-cell">{humanSize(v.size)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      <p className="text-muted-foreground text-xs">
        Left for step 3: filters, sort, grid with filmstrip, Duplicates, parts, merge, video dialog.
      </p>
    </div>
  )
}
