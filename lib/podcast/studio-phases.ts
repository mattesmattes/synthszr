// The phase is persisted independently of progress. A long model call has
// no meaningful per-token percentage, so only advance at real milestones.
export const STUDIO_OWNER = 'podcast-studio-v1'
export const scriptMilestones = {
  preparing: 2,
  directing: 5,
  writing: 10,
  dialogue: 20,
  bridge: 25,
  reviewing: 28,
} as const

export type ScriptPhase = keyof typeof scriptMilestones
export type StudioPhase = 'queued' | ScriptPhase | 'audio_pending' | 'recording' | 'mix_pending' | 'mixing' | 'saving' | 'memory' | 'done'
export type StudioRequest = {
  postId: string
  locale: string
  durationMinutes: number
  smalltalkTopic?: string
  testRun: boolean
}
