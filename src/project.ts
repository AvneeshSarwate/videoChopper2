import { useReducer } from 'react'
import { defaults, type Cue, type Media, type Settings } from './playback'

export type Project = {
  media: Media[]
  cues: Record<number, Cue>
  settings: Settings
}

declare global {
  interface Window {
    projectFiles: {
      save(project: Project, saveAs: boolean): Promise<string | null>
      open(): Promise<{ name: string; project: Project } | null>
      clear(): Promise<void>
      onCommand(callback: (action: string) => void): () => void
    }
  }
}

type History = {
  past: Project[]
  current: Project
  future: Project[]
  group?: { key: string; time: number }
}

type Action =
  | { type: 'edit'; apply: (project: Project) => Project; key?: string; time: number }
  | { type: 'replace'; project: Project }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'checkpoint' }

function start(current: Project): History {
  return { current, past: [], future: [] }
}

export function blankProject(): Project {
  return { media: [], cues: {}, settings: { ...defaults } }
}

function reduce(history: History, action: Action): History {
  const { past, current, future, group } = history
  switch (action.type) {
    case 'replace': return start(action.project)
    case 'checkpoint': return { ...history, group: undefined }
    case 'undo': {
      const previous = past.at(-1)
      return previous ? { past: past.slice(0, -1), current: previous, future: [current, ...future] } : history
    }
    case 'redo': {
      const next = future[0]
      return next ? { past: [...past, current], current: next, future: future.slice(1) } : history
    }
    case 'edit': {
      const next = action.apply(current)
      if (next === current || JSON.stringify(next) === JSON.stringify(current)) return history
      const merge = action.key && group?.key === action.key && (action.key.startsWith('drag-') || action.time - group.time < 450)
      return {
        current: next,
        past: merge ? past : [...past.slice(-199), current],
        future: [],
        group: action.key ? { key: action.key, time: action.time } : undefined
      }
    }
  }
}

export function useProject(initial: Project) {
  const [history, dispatch] = useReducer(reduce, initial, start)
  return {
    ...history,
    edit: (apply: (project: Project) => Project, key?: string) =>
      dispatch({ type: 'edit', apply, key, time: performance.now() }),
    replace: (project: Project) => dispatch({ type: 'replace', project }),
    undo: () => dispatch({ type: 'undo' }),
    redo: () => dispatch({ type: 'redo' }),
    checkpoint: () => dispatch({ type: 'checkpoint' })
  }
}
