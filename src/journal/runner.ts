/**
 * Runs the journal's block cells in one Python, like a notebook: a cell's datasets stay in
 * Python for the cells below. Running a cell first runs the cells above it that have not run
 * (or changed since), so the datasets it uses are always there.
 *
 * Uses the same worker as the single canvas, with its own instance.
 */
import { explainError } from "../blocks/errors";
import { pythonFiles } from "../blocks/fileStore";
import { generate } from "../blocks/program";
import { signatures } from "../blocks/runState";
import {
  snapshotFrom,
  viewFrom,
  type Snapshot,
  type View,
} from "../core/fromPython";
import { t } from "../i18n";
import { useAppStore } from "../store/useAppStore";
import { canvasOf } from "./canvases";
import { isBlockCell, runOf, useJournalStore, type BlockCell } from "./store";

type Message =
  | { type: "status"; runId: number; status: "loading" | "running" }
  | { type: "output"; runId: number; value: string }
  | { type: "complete"; runId: number; result?: string }
  | { type: "error"; runId: number; message: string }
  | {
      type: "view";
      runId: number;
      kind: string;
      title: string;
      data: string;
      options: string;
    }
  | { type: "snapshot"; runId: number; block: string; data: string }
  | { type: "hint"; runId: number; text: string };

type Result = {
  views: View[];
  hints: string[];
  snapshots: Record<string, Snapshot>;
  output: string;
  error: string | null;
};

let worker: Worker | null = null;
let runId = 0;
let pending: {
  id: number;
  result: Result;
  resolve: (result: Result) => void;
} | null = null;

const finish = (error: string | null) => {
  if (!pending) return;
  const done = pending;
  pending = null;
  done.resolve({ ...done.result, error });
};

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(
    new URL("../workers/python.worker.ts", import.meta.url),
    { type: "module" },
  );
  created.onmessage = ({ data }: MessageEvent<Message>) => {
    if (!pending || data.runId !== pending.id) return;
    const result = pending.result;
    if (data.type === "snapshot")
      result.snapshots[data.block] = snapshotFrom(data.data);
    else if (data.type === "hint") result.hints.push(data.text);
    else if (data.type === "view") {
      try {
        result.views.push(viewFrom(data));
      } catch (error) {
        result.output += `${String(error)}\n`;
      }
    } else if (data.type === "output") result.output += data.value;
    else if (data.type === "complete") finish(null);
    else if (data.type === "error") finish(data.message);
  };
  created.onerror = (event) => {
    if (worker !== created) return;
    // A crashed Python has lost every dataset: the next run starts afresh.
    created.terminate();
    worker = null;
    useJournalStore.getState().forgetRuns();
    finish(event.message || t("run.crashed"));
  };
  worker = created;
  return created;
}

/** Runs code in the journal's Python; resolves when it is done or failed. */
function runCode(code: string): Promise<Result> {
  return new Promise((resolve) => {
    const id = ++runId;
    pending = {
      id,
      result: { views: [], hints: [], snapshots: {}, output: "", error: null },
      resolve,
    };
    getWorker().postMessage({
      type: "run",
      runId: id,
      code,
      files: pythonFiles(),
    });
  });
}

/** Python is loading or running. */
export const isRunning = () => pending !== null;

/** Stops Python (e.g. a slow request): every dataset is gone, so cells must run again. */
export function stopJournal() {
  worker?.terminate();
  worker = null;
  finish(t("run.stopped"));
  useJournalStore.getState().forgetRuns();
}

let queue: Promise<unknown> = Promise.resolve();
/** One run after the other, so cells always run in the journal's order. */
const enqueue = <T>(task: () => Promise<T>) => {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
};

async function execute(cellId: string): Promise<boolean> {
  const store = useJournalStore.getState();
  const workspace = canvasOf(cellId);
  if (!workspace) return true;
  const code = generate(workspace);
  store.setRun(cellId, { status: "running", code: code.shown });
  if (!code.run.trim()) {
    store.setRun(cellId, {
      status: "done",
      views: [],
      hints: [],
      output: "",
      error: null,
    });
    return true;
  }
  const app = useAppStore.getState();
  const result = await runCode(code.run);
  // Block ids are unique across cells: one map for the whole journal, as the blocks read it.
  // This cell's blocks keep only what this run noted: a block that ran before and failed now
  // must not look finished (the failed block is the first one without a note).
  const own = new Set(workspace.getAllBlocks(false).map((block) => block.id));
  const others = Object.fromEntries(
    Object.entries(useAppStore.getState().snapshots).filter(
      ([id]) => !own.has(id),
    ),
  );
  const snapshots = { ...others, ...result.snapshots };
  app.setSnapshots(snapshots);
  const before = useAppStore.getState().lastRun;
  app.setLastRun({
    code: "",
    files: app.filesVersion,
    signatures: {
      ...before?.signatures,
      ...signatures(workspace, app.filesVersion),
    },
  });
  const failure = result.error
    ? explainError(result.error, workspace, snapshots)
    : null;
  // The canvas marks the block it failed at; a failure in this cell from before is over.
  const previous = useAppStore.getState().failure;
  if (failure?.blockId)
    app.setFailure({ blockId: failure.blockId, text: failure.text });
  else if (previous && workspace.getBlockById(previous.blockId))
    app.setFailure(null);
  useJournalStore.getState().setRun(cellId, {
    status: result.error ? "error" : "done",
    views: result.views,
    hints: result.hints,
    output: result.output,
    error: failure ? { text: failure.text, blockId: failure.blockId } : null,
  });
  return !result.error;
}

/**
 * A cell that could not run because a cell above it failed: it says which one, instead of
 * showing nothing (its datasets may need that cell's).
 */
function blockedBy(cells: BlockCell[], failed: BlockCell) {
  const store = useJournalStore.getState();
  const text = t("journal.blockedBy", {
    title: failed.title || t(`journal.cell.${failed.type}`),
  });
  for (const cell of cells) {
    store.setRun(cell.id, {
      status: "error",
      views: [],
      hints: [],
      output: "",
      error: { text, blockId: null, title: t("journal.blocked") },
    });
  }
}

/** Runs one cell, after the cells above it that have not run as they are now. */
export const runCell = (cellId: string) =>
  enqueue(async () => {
    const { journal, runs } = useJournalStore.getState();
    const index = journal.cells.findIndex((cell) => cell.id === cellId);
    for (const cell of journal.cells.slice(0, index + 1)) {
      if (!isBlockCell(cell)) continue;
      if (cell.id !== cellId && runOf(runs, cell.id).status === "done")
        continue;
      if (!(await execute(cell.id))) {
        const target = journal.cells[index];
        if (cell.id !== cellId && isBlockCell(target))
          blockedBy([target], cell);
        return false;
      }
    }
    return true;
  });

/** Runs every block cell, top to bottom; stops at the first that fails, and the cells below say why. */
export const runAll = () =>
  enqueue(async () => {
    const cells = useJournalStore.getState().journal.cells.filter(isBlockCell);
    for (const [i, cell] of cells.entries()) {
      if (await execute(cell.id)) continue;
      blockedBy(cells.slice(i + 1), cell);
      return false;
    }
    return true;
  });
