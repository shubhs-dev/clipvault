export function humanSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`
}

export function humanDuration(seconds: number): string {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Bytes per second as the page shows a download speed (decimal units, as yt-dlp's are). */
export function humanRate(bytesPerSecond: number): string {
  if (!bytesPerSecond) return ''
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s']
  let value = bytesPerSecond
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`
}

/** A time left: "45s", "3m 07s", "1h 05m". */
export function humanTimeLeft(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (h) return `${h}h ${pad(m)}m`
  return m ? `${m}m ${pad(s)}s` : `${s}s`
}

/** A Unix time (seconds) as a local clock time. */
export function clockTime(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** An ISO date as "3 Dec 2026". */
export function shortDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Bits per second as a bitrate: "128 kb/s", "8.5 Mb/s" (decimal units, as ffprobe's are). */
export function humanBitrate(bitsPerSecond: number): string {
  if (!bitsPerSecond) return ''
  const units = ['b/s', 'kb/s', 'Mb/s', 'Gb/s']
  let value = bitsPerSecond
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`
}

/** Bytes in decimal units, as Finder counts them and as the warning limits are set: "312 GB",
 * "2 TB". */
export function diskSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  const shown = value >= 100 || unit === 0 ? Math.round(value) : Number(value.toFixed(1))
  return `${shown} ${units[unit]}`
}
