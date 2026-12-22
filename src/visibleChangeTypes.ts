/** The "Configure Visible Change Types" picker: which overlay categories are shown. Pure, so the
 *  write plan is testable without VS Code. Every setting here must be contributed in
 *  package.json; VS Code refuses to write an unregistered key. */
export interface VisibleChangeType {
  label: string;
  setting: string;
  /** The setting stores "hidden" rather than "shown" (visualization.hideComments). */
  inverted?: boolean;
}

export const VISIBLE_CHANGE_TYPES: readonly VisibleChangeType[] = [
  { label: "Additions", setting: "visualization.showAdditions" },
  { label: "Deletions", setting: "visualization.showDeletions" },
  { label: "Modifications", setting: "visualization.showModifications" },
  { label: "Moves and Refactorings", setting: "visualization.movedCode" },
  { label: "Inline Deletion Markers", setting: "visualization.inlineDeletionMarkers" },
  { label: "Comment Changes", setting: "visualization.hideComments", inverted: true },
];

/** The settings to write after the picker closes: only those whose stored value changes, so
 *  accepting the picker unchanged writes nothing (and never creates .vscode/settings.json). */
export function visibleChangeTypeWrites(
  shownNow: ReadonlyMap<string, boolean>,
  pickedSettings: ReadonlySet<string>,
): { setting: string; value: boolean }[] {
  return VISIBLE_CHANGE_TYPES.flatMap((type) => {
    const shown = pickedSettings.has(type.setting);
    if (shownNow.get(type.setting) === shown) {
      return [];
    }
    return [{ setting: type.setting, value: type.inverted ? !shown : shown }];
  });
}
