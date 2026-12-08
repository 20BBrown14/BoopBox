import type { BrowseNode } from "../sources/api";
import { cleanText } from "../users/validation";
import type {
  MappingDetail,
  MappingEntry,
  MappingSave,
  PlayOrder,
  PlayType,
} from "./api";

/** `key` is client-only and never changes, so a row keeps its identity as it moves. */
export type DraftEntry = Omit<MappingEntry, "id"> & {
  id: number | null;
  key: string;
};

export interface MappingDraft {
  name: string;
  play_order: PlayOrder;
  play_type: PlayType;
  all_devices: boolean;
  device_ids: string[];
  entries: DraftEntry[];
}

/** A node the picker can add: one with a `kind`. */
export type PickedNode = BrowseNode & {
  kind: NonNullable<BrowseNode["kind"]>;
};

let newEntries = 0;

/**
 * New and replaced entries show as found: the picker has just seen them on
 * the source. The status is never sent; the server stores them unchecked.
 */
export function newEntry(
  node: PickedNode,
  source: { id: number; name: string },
): DraftEntry {
  newEntries += 1;
  return {
    id: null,
    key: `n${newEntries}`,
    source_id: source.id,
    source_name: source.name,
    source_usable: true,
    item: node.id,
    kind: node.kind,
    title: node.title,
    status: "ok",
    status_checked_at: null,
  };
}

/** Same row and source, a different item. */
export function replaced(entry: DraftEntry, node: PickedNode): DraftEntry {
  return {
    ...entry,
    item: node.id,
    kind: node.kind,
    title: node.title,
    status: "ok",
    status_checked_at: null,
  };
}

export function draftOf(mapping: MappingDetail): MappingDraft {
  return {
    name: mapping.name,
    play_order: mapping.play_order,
    play_type: mapping.play_type,
    all_devices: mapping.all_devices,
    device_ids: [...mapping.device_ids],
    entries: mapping.entries.map((entry) => ({
      ...entry,
      key: `e${entry.id}`,
    })),
  };
}

export function saveBody(
  mapping: MappingDetail,
  draft: MappingDraft,
): MappingSave {
  return {
    expected_updated_at: mapping.updated_at,
    name: cleanText(draft.name),
    play_order: draft.play_order,
    play_type: draft.play_type,
    all_devices: draft.all_devices,
    device_ids: draft.device_ids,
    entries: draft.entries.map((entry) => ({
      ...(entry.id === null ? {} : { id: entry.id }),
      source_id: entry.source_id,
      item: entry.item,
      kind: entry.kind,
      title: entry.title,
    })),
  };
}
