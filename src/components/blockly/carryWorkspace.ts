import * as Blockly from "blockly";

/**
 * Keeps the blocks of the single canvas when the page reloads (language switch, or a switch to
 * the journal and back). sessionStorage: survives the reload, but not closing the tab.
 */
const CARRY_KEY = "spockly.carryWorkspace";
let activeWorkspace: Blockly.WorkspaceSvg | null = null;
let carried: Record<string, unknown> | null | undefined;

/**
 * The carried blocks, read on first use: only the single canvas takes them, so the journal
 * leaves them for when students come back. Kept for the page's lifetime (React mounts twice in
 * development).
 */
export function carriedState(): Record<string, unknown> | null {
  if (carried !== undefined) return carried;
  try {
    const json = window.sessionStorage.getItem(CARRY_KEY);
    window.sessionStorage.removeItem(CARRY_KEY);
    carried = json ? (JSON.parse(json) as Record<string, unknown>) : null;
  } catch {
    carried = null;
  }
  return carried;
}

export function setActiveWorkspace(workspace: Blockly.WorkspaceSvg | null) {
  activeWorkspace = workspace;
}

/** The workspace students work in (in the journal: the cell they last clicked into). */
export const getActiveWorkspace = () => activeWorkspace;

/** The single canvas, kept for the reload (not the journal's cells: the journal keeps itself). */
let mainWorkspace: Blockly.WorkspaceSvg | null = null;
export const setMainWorkspace = (workspace: Blockly.WorkspaceSvg | null) => {
  mainWorkspace = workspace;
};

export function saveWorkspaceForReload() {
  if (!mainWorkspace) return;
  try {
    const state = Blockly.serialization.workspaces.save(mainWorkspace);
    window.sessionStorage.setItem(CARRY_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("[workspace] could not keep blocks across reload", error);
  }
}
