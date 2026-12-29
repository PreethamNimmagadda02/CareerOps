/**
 * The commands a user may start. Scan and scoring runs are queued as jobs
 * (`POST /api/pipeline/[command]`) and run on the worker tier (see `src/worker/`), never here.
 */
export type { UserCommand as PipelineCommand } from "../../src/lib/pipeline-commands";
