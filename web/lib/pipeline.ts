/**
 * The web tier no longer spawns pipeline processes. Scan/evaluate runs are
 * enqueued as durable jobs (`POST /api/pipeline/[command]`) and executed on the
 * worker tier (see `src/worker/`), keeping Playwright/Chromium/LLM work off the
 * web nodes so they stay stateless and horizontally scalable.
 *
 * This module now only re-exports the shared command type/helpers so existing
 * `@/lib/pipeline` imports keep working. It exports the commands a USER may
 * start: background commands such as `refresh` are the worker's alone, so
 * browser code can't name them.
 */
export {
  USER_COMMANDS as PIPELINE_COMMANDS,
  isUserCommand as isPipelineCommand,
  type UserCommand as PipelineCommand,
} from "../../src/lib/pipeline-commands";
