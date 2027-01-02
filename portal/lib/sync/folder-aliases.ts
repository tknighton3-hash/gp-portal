/**
 * GP folders that Trey has merged into another GP's record. Files in the first
 * folder belong to the GP of the second, so the sync never makes a separate record
 * for them. Paths are relative to the GP folders root, as in firms.folder_path.
 */
export const FOLDER_ALIASES: Record<string, string> = {
  "PE Prelim DD/ION Capital": "PE Prelim DD/ION", // same firm (ion-am.com), merged 2027-01-02
};
