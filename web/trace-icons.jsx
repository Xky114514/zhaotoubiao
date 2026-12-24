import React from 'react'
import {
  FileInput,
  FileCheck2,
  Bot,
  Network,
  Database,
  Wrench,
  FilePenLine,
  Cpu,
  Workflow,
  Split,
  GitFork,
  History,
  UserRound,
  Layers,
  Code2,
  HelpCircle,
  CheckCircle2,
  Circle,
  Clock3,
  XCircle,
  CircleAlert,
  LoaderCircle,
  PauseCircle,
  CircleDashed,
} from 'lucide-react'
import { kinds, states } from './trace-data'
const symbols = {
  task: Workflow,
  run: Layers,
  program: Code2,
  input: FileInput,
  agent: Bot,
  subagent: Network,
  model: Cpu,
  mcp: Wrench,
  retrieval: Database,
  chapter: FilePenLine,
  human: UserRound,
  parallel: GitFork,
  revision: History,
  decision: Split,
  delivery: FileCheck2,
}
export function Glyph({ kind, size = 15 }) {
  const Icon = symbols[kind] || HelpCircle
  return (
    <span className={'tr-glyph tr-kind-' + kind} title={kinds[kind]}>
      <Icon size={size} />
    </span>
  )
}
export function StatusIcon({ status, label = false }) {
  const Icon =
    {
      done: CheckCircle2,
      running: LoaderCircle,
      failed: XCircle,
      blocked: CircleAlert,
      checkpoint: PauseCircle,
      paused: PauseCircle,
      waiting: Clock3,
      queued: Clock3,
      planned: Circle,
    }[status] || CircleDashed
  return (
    <span className={'tr-state ' + status} title={states[status]}>
      <Icon aria-label={states[status]} className={status === 'running' ? 'spin' : ''} size={15} />
      {label && (states[status] || '未记录')}
    </span>
  )
}
