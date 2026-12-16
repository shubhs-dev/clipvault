/** Why the pipeline parked a file instead of deciding (`ReviewItem.reason`). */
const VERDICT: Record<string, string> = {
  ambiguous: 'Same video, and neither copy is clearly better',
  downgrade: "Lower resolution than the library's copy",
  upgrade: "Better than the library's copy",
  more_complete: "Longer than the library's copy",
  different_video: 'Same name, but the pictures differ',
}
export const verdictText = (reason: string) => VERDICT[reason] ?? reason
